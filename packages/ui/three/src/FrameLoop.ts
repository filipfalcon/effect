/**
 * The frame loop: per-frame work beside the Elm loop, not inside it.
 *
 * A step mutates nodes directly and sends no message, so a spinning mesh
 * costs one function call per frame rather than an `update`, a view and a
 * diff. The Model holds intent, such as a speed or a target; steps apply the
 * motion.
 *
 * **Stages.** Steps run in stages, ordered by their `before` and `after`
 * constraints, and by `order` within a stage. `Input` runs first, then
 * `Update`, and `Render` last; `Render` runs only on frames that should
 * draw. A stage's `run` callback decides how often its steps run in a frame,
 * which is how a fixed-timestep physics stage runs them several times or not
 * at all.
 *
 * **Frames** come from `HtmlSubscription.AnimationFrames`, which the browser
 * host provides and `TestAnimationFrames` fires in tests. The loop listens
 * only while it needs frames, so an idle on-demand scene schedules nothing.
 *
 * **Render modes.**
 * - `"on-demand"`: draws when something invalidated the frame, or while a
 *   step that invalidates runs.
 * - `"always"`: draws every frame.
 * - `"manual"`: listens for no frames; each `advance` runs and draws one.
 *
 * Registering is cheap: added steps are sorted in once, at the start of the
 * next frame, and removed ones are dropped after it. The frame itself walks
 * flat arrays and allocates nothing.
 *
 * What throws is reported to `console.error`: a step, which is removed,
 * unless it has its own `onError`, and a stage's `run` callback, whose steps
 * then skip that frame.
 *
 * @stability experimental
 * @since 4.2.0
 */
import * as Context from "effect/Context"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Stream from "effect/Stream"
import type * as Command from "effect/ui/Command"
import type * as HtmlSubscription from "effect/ui/html/HtmlSubscription"
import * as Mount from "effect/ui/Mount"

/**
 * What a step gets each frame. The loop reuses one object; don't keep it.
 *
 * @stability experimental
 * @category models
 * @since 4.2.0
 */
export interface Frame {
  /** Seconds since the last frame, or the stage's fixed step. */
  readonly delta: number
  /** Seconds since the loop started. */
  readonly elapsed: number
  /** Draws this frame even if nothing else asked for it. */
  readonly invalidate: () => void
}

/**
 * Per-frame work: mutates nodes and sends no message.
 *
 * @stability experimental
 * @category models
 * @since 4.2.0
 */
export type Step = (frame: Frame) => void

/**
 * When the loop draws: on demand, every frame, or only when advanced by hand.
 *
 * @stability experimental
 * @category models
 * @since 4.2.0
 */
export type RenderMode = "on-demand" | "always" | "manual"

/**
 * A group of steps, ordered against other stages.
 *
 * @stability experimental
 * @category models
 * @since 4.2.0
 */
export interface Stage {
  readonly name: string
  readonly before: ReadonlyArray<Stage>
  readonly after: ReadonlyArray<Stage>
  /**
   * Runs the stage's steps for a frame: once, several times with a fixed
   * delta, or not at all. Without it they run once.
   */
  readonly run:
    | ((frame: Frame, runSteps: (delta?: number) => void) => void)
    | undefined
}

/**
 * Creates a stage. Stages are values, so two libraries' stages never collide.
 *
 * @stability experimental
 * @category constructors
 * @since 4.2.0
 */
export const stage = (
  name: string,
  options?: {
    readonly before?: ReadonlyArray<Stage> | undefined
    readonly after?: ReadonlyArray<Stage> | undefined
    readonly run?: Stage["run"] | undefined
  }
): Stage => ({
  name,
  before: options?.before ?? [],
  after: options?.after ?? [],
  run: options?.run
})

/**
 * The stage where steps run by default, before rendering.
 *
 * @stability experimental
 * @category constants
 * @since 4.2.0
 */
export const Update: Stage = stage("update")

/**
 * The stage where input is read, before `Update`: coalesced pointer moves,
 * for one.
 *
 * @stability experimental
 * @category constants
 * @since 4.2.0
 */
export const Input: Stage = stage("input", { before: [Update] })

/**
 * The stage where the scene is drawn. It runs only on frames that should
 * draw.
 *
 * @stability experimental
 * @category constants
 * @since 4.2.0
 */
export const Render: Stage = stage("render", { after: [Update] })

/**
 * Where a step runs and how it affects drawing.
 *
 * @stability experimental
 * @category models
 * @since 4.2.0
 */
export interface StepOptions {
  /** `Update` by default. */
  readonly stage?: Stage | undefined
  /** Lower runs first within a stage. */
  readonly order?: number | undefined
  /**
   * `"always"`, the default, draws every frame while the step runs. A step
   * that settles takes `"never"` and calls `frame.invalidate()` while it
   * still moves something.
   */
  readonly invalidate?: "always" | "never" | undefined
  /** Called with what the step threw. The step is removed first. */
  readonly onError?: ((error: unknown) => void) | undefined
}

/**
 * A frame loop: its steps, and the requests for frames.
 *
 * @stability experimental
 * @category services
 * @since 4.2.0
 */
export interface FrameLoopShape {
  /** Adds a step and returns its removal. */
  readonly add: (step: Step, options?: StepOptions | undefined) => () => void
  /** Asks for the next frame to be drawn. */
  readonly invalidate: () => void
  /**
   * Asks for the next frame without drawing it, so its steps run: a
   * coalesced pointer move waiting in `Input`, for one.
   */
  readonly request: () => void
  /**
   * Runs one frame with `delta` in seconds and returns whether it drew. The
   * frame source calls it; manual mode and tests call it directly.
   */
  readonly advance: (delta: number) => boolean
  /** Stops listening for frames. */
  readonly close: () => void
}

/**
 * Service for the frame loop of a running scene.
 *
 * @stability experimental
 * @category services
 * @since 4.2.0
 */
export class FrameLoop extends Context.Service<FrameLoop, FrameLoopShape>()(
  "@effect/ui-three/FrameLoop"
) {}

interface Entry {
  readonly step: Step
  readonly stage: Stage
  readonly order: number
  readonly seq: number
  readonly auto: boolean
  readonly onError: ((error: unknown) => void) | undefined
  removed: boolean
}

/** Orders stages by their constraints, keeping first-seen order otherwise. */
const sortStages = (seeds: Iterable<Stage>): Array<Stage> => {
  const all: Array<Stage> = []
  const seen = new Set<Stage>()
  const visit = (s: Stage) => {
    if (seen.has(s)) return
    seen.add(s)
    all.push(s)
    for (const other of s.before) visit(other)
    for (const other of s.after) visit(other)
  }
  for (const s of seeds) visit(s)
  const edges = new Map<Stage, Set<Stage>>(all.map((s) => [s, new Set()]))
  for (const s of all) {
    for (const later of s.before) edges.get(s)!.add(later)
    for (const earlier of s.after) edges.get(earlier)!.add(s)
  }
  const incoming = new Map<Stage, number>(all.map((s) => [s, 0]))
  for (const targets of edges.values()) {
    for (const t of targets) incoming.set(t, incoming.get(t)! + 1)
  }
  const ready = all.filter((s) => incoming.get(s) === 0)
  const sorted: Array<Stage> = []
  while (ready.length > 0) {
    const s = ready.shift()!
    sorted.push(s)
    for (const t of edges.get(s)!) {
      const n = incoming.get(t)! - 1
      incoming.set(t, n)
      if (n === 0) ready.push(t)
    }
  }
  if (sorted.length !== all.length) {
    throw new Error("FrameLoop: stage constraints form a cycle")
  }
  return sorted
}

const reportError = (error: unknown) => {
  // oxlint-disable-next-line no-console
  console.error("Three.js: a frame step threw and was removed", error)
}

/**
 * Options for `make`.
 *
 * @stability experimental
 * @category models
 * @since 4.2.0
 */
export interface MakeOptions {
  /** `"on-demand"` by default. */
  readonly mode?: RenderMode | undefined
  /** Where frames come from. Without one, only `advance` runs frames. */
  readonly frames?: HtmlSubscription.AnimationFrames | undefined
}

/**
 * Creates a frame loop that listens to `frames` while it needs them. Its
 * first frame draws.
 *
 * @stability experimental
 * @category constructors
 * @since 4.2.0
 */
export const make = (options?: MakeOptions | undefined): FrameLoopShape => {
  const mode: RenderMode = options?.mode ?? "on-demand"
  const frames = options?.frames

  let stages: Array<Stage> = sortStages([Input, Update, Render])
  let byStage: Array<Array<Entry>> = stages.map(() => [])
  let pending: Array<Entry> = []
  let removedSome = false
  let autoCount = 0
  let seq = 0

  let invalidated = true
  let requested = false
  let elapsed = 0

  const frame = {
    delta: 0,
    elapsed: 0,
    invalidate: () => {
      invalidated = true
    }
  }

  let unlisten: (() => void) | undefined
  let last = 0

  const needsFrames = () =>
    frames !== undefined && mode !== "manual" &&
    (mode === "always" || invalidated || requested || autoCount > 0 ||
      pending.length > 0)

  const stop = () => {
    if (unlisten === undefined) return
    const f = unlisten
    unlisten = undefined
    f()
  }

  const wake = () => {
    if (unlisten !== undefined || !needsFrames()) return
    // Measured from now, so a resumed loop doesn't see the idle time as delta.
    last = frames!.now()
    unlisten = frames!.listen((time) => {
      const delta = Math.max(0, time - last) / 1000
      last = time
      advance(delta)
      if (!needsFrames()) stop()
    })
  }

  const settle = () => {
    if (pending.length > 0) {
      if (pending.some((e) => !stages.includes(e.stage))) {
        const old = new Map(stages.map((s, i) => [s, byStage[i]!]))
        stages = sortStages([...stages, ...pending.map((e) => e.stage)])
        byStage = stages.map((s) => old.get(s) ?? [])
      }
      const touched = new Set<number>()
      for (const entry of pending) {
        if (entry.removed) continue
        const index = stages.indexOf(entry.stage)
        byStage[index]!.push(entry)
        touched.add(index)
      }
      pending = []
      for (const index of touched) {
        byStage[index]!.sort((a, b) => a.order - b.order || a.seq - b.seq)
      }
    }
  }

  const compact = () => {
    if (!removedSome) return
    removedSome = false
    byStage = byStage.map((entries) => entries.filter((e) => !e.removed))
  }

  const remove = (entry: Entry) => {
    if (entry.removed) return
    entry.removed = true
    removedSome = true
    if (entry.auto) autoCount--
  }

  const add: FrameLoopShape["add"] = (step, stepOptions) => {
    const entry: Entry = {
      step,
      stage: stepOptions?.stage ?? Update,
      order: stepOptions?.order ?? 0,
      seq: seq++,
      auto: (stepOptions?.invalidate ?? "always") === "always",
      onError: stepOptions?.onError,
      removed: false
    }
    pending.push(entry)
    if (entry.auto) autoCount++
    wake()
    return () => remove(entry)
  }

  const runEntries = (entries: Array<Entry>) => {
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i]!
      if (entry.removed) continue
      try {
        entry.step(frame)
      } catch (error) {
        remove(entry)
        ;(entry.onError ?? reportError)(error)
      }
    }
  }

  const advance = (delta: number): boolean => {
    requested = false
    settle()
    elapsed += delta
    frame.elapsed = elapsed
    let draw = false
    for (let s = 0; s < stages.length; s++) {
      const current = stages[s]!
      if (current === Render) {
        draw = mode === "always" || mode === "manual" || invalidated ||
          autoCount > 0
        invalidated = false
        if (!draw) continue
      }
      const entries = byStage[s]!
      frame.delta = delta
      if (current.run === undefined) {
        runEntries(entries)
      } else {
        // A stage that throws skips its steps for this frame; the rest run.
        try {
          current.run(frame, (fixed) => {
            frame.delta = fixed ?? delta
            runEntries(entries)
          })
        } catch (error) {
          // oxlint-disable-next-line no-console
          console.error(`Three.js: frame stage "${current.name}" threw`, error)
        }
      }
    }
    compact()
    return draw
  }

  wake()

  return {
    add,
    invalidate() {
      invalidated = true
      wake()
    },
    request() {
      requested = true
      wake()
    },
    advance,
    close: stop
  }
}

/**
 * Defines a mount that runs a step on its node every frame for as long as
 * the element lives.
 *
 * **Details**
 *
 * `setup` runs once, as an Effect that may use services, and returns the
 * step. It gets the node and `args()`, which reads the latest args without a
 * re-render. A step that throws is removed and fails the mount, which fails
 * the component that rendered it.
 *
 * **Example** (Spinning a mesh at the Model's speed)
 *
 * ```ts
 * import { FrameLoop } from "@effect/ui-three"
 * import { Effect, Schema } from "effect"
 * import type * as THREE from "three"
 *
 * const Spin = FrameLoop.step(
 *   "Spin",
 *   { args: { speed: Schema.Number } },
 *   (node: THREE.Object3D, args) =>
 *     Effect.succeed((frame: FrameLoop.Frame) => {
 *       node.rotation.y += args().speed * frame.delta
 *     })
 * )
 *
 * // In a view: h.mesh.onMount(Spin({ speed: model.speed }))
 * ```
 *
 * @stability experimental
 * @category constructors
 * @since 4.2.0
 */
export const step = <
  const Name extends string,
  const In extends Command.ArgsInput,
  Node,
  R = never
>(
  name: Name,
  options: Pick<StepOptions, "stage" | "order" | "invalidate"> & {
    readonly args: In
  },
  setup: (
    node: Node,
    args: () => Command.ArgsOf<In>
  ) => Effect.Effect<Step, never, R>
) =>
  Mount.make(
    name,
    { args: options.args },
    (node: Node, initial, changes) =>
      Effect.gen(function*() {
        let current = initial
        const loop = yield* FrameLoop
        const run = yield* setup(node, () => current)
        const failed = yield* Deferred.make<never>()
        // Runs until the element unmounts, or the step throws.
        return yield* Effect.acquireUseRelease(
          Effect.sync(() =>
            loop.add(run, {
              stage: options.stage,
              order: options.order,
              invalidate: options.invalidate,
              onError: (error) => {
                Deferred.doneUnsafe(failed, Effect.die(error))
              }
            })
          ),
          () =>
            Effect.raceFirst(
              Stream.runForEach(changes, (next) =>
                Effect.sync(() => {
                  current = next
                })).pipe(Effect.andThen(Effect.never)),
              Deferred.await(failed)
            ),
          (removeStep) => Effect.sync(removeStep)
        )
      })
  )
