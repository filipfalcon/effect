/**
 * Embeds a Three.js scene in an HTML view: a mount on `<canvas>` that runs
 * the scene component as a root of its own, on `ThreeHost.layerFromCanvas`.
 * For a Three.js app with no HTML around it, use `ThreeHost.mount`.
 *
 * **Example** (Embedding a scene in a page)
 *
 * ```ts
 * import { Three, ThreeCanvas } from "@effect/ui-three"
 * import { Schema } from "effect"
 * import { UiSchema } from "effect/ui"
 * import { Html } from "effect/ui/html"
 *
 * const Picked = UiSchema.TaggedEnum({ Picked: { id: Schema.Number } })
 *
 * const Cubes = Three.component({
 *   name: "Cubes",
 *   props: Schema.Struct({ count: Schema.Number }),
 *   model: Schema.Null,
 *   message: Schema.Number,
 *   events: Picked
 * }).make({
 *   init: () => null,
 *   update: ($, id) => $.emit(Picked.Picked({ id })),
 *   view: (h) =>
 *     h.group(
 *       ...Array.from({ length: h.props.count }, (_, id) =>
 *         h.mesh.key(String(id)).props({ position: [id * 1.6, 0, 0] }).on("click", id).children(
 *           h.boxGeometry,
 *           h.meshNormalMaterial
 *         ))
 *     )
 * })
 *
 * const CubesCanvas = ThreeCanvas.make("CubesCanvas", Cubes)
 *
 * export const Page = Html.component({
 *   name: "Page",
 *   model: Schema.NullOr(Schema.Number),
 *   message: Schema.Number
 * }).make({
 *   init: () => null,
 *   update: (_, id) => id,
 *   view: (h, picked) =>
 *     h.main(
 *       ThreeCanvas.view(h, CubesCanvas, {
 *         props: { count: 3 },
 *         onEmit: ({ id }) => id
 *       }).attr("aria-label", "Cubes"),
 *       h.p(picked === null ? "Click a cube." : `Picked cube ${picked}.`)
 *     )
 * })
 * ```
 *
 * - **Typed across the boundary.** `make` takes the scene component, so the
 *   mount's args carry its props, its reports carry its events, and the
 *   services it needs join the requirements of the HTML component that
 *   renders the canvas. A missing service is a compile error there.
 * - **Props in, events out.** New props reach the scene through its root's
 *   `setProps`, and new settings the renderer. Its events come out as
 *   `Emitted` reports.
 * - **Failures.** A scene that fails, or a renderer that throws while
 *   drawing, fails the mount as a defect, which fails the HTML component
 *   that rendered the canvas, as any failed mount does. A renderer that
 *   can't start is reported as `RendererUnavailable`, so the page can offer
 *   another.
 * - **Its own root.** The scene inherits the page's services, but has its
 *   own query cache and message log. Share state with the page through
 *   `UiAtom.share`. Each canvas mounted is a root with a path of its own.
 * - On the server, and in `HtmlScene`, mounts don't run, so the canvas
 *   renders empty. `HtmlScene` checks the mount's args with `expectMount`,
 *   and feeds reports back with `mounted`.
 *
 * @stability experimental
 * @since 4.2.0
 */
import * as Cause from "effect/Cause"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Queue from "effect/Queue"
import * as Stream from "effect/Stream"
import * as Component from "effect/ui/Component"
import type * as Canvas from "effect/ui/html/Canvas"
import * as Mount from "effect/ui/Mount"
import * as Renderer from "effect/ui/Renderer"
import * as View from "effect/ui/View"
import type * as THREE from "three"
import type * as FrameLoop from "./FrameLoop.ts"
import type * as Interaction from "./Interaction.ts"
import * as Three from "./Three.ts"
import * as ThreeHost from "./ThreeHost.ts"
import * as ThreeRenderer from "./ThreeRenderer.ts"
import type * as Viewport from "./Viewport.ts"

/**
 * Report that the scene emitted `event`.
 *
 * @stability experimental
 * @category models
 * @since 4.2.0
 */
export interface Emitted<Events> {
  readonly _tag: "Emitted"
  readonly event: Events
}

/**
 * Report that the renderer started, drawing with `backend`.
 *
 * @stability experimental
 * @category models
 * @since 4.2.0
 */
export interface RendererReady {
  readonly _tag: "RendererReady"
  readonly backend: ThreeRenderer.Backend
}

/**
 * Report that the renderer couldn't start, for `reason`, so the scene isn't
 * mounted.
 *
 * @stability experimental
 * @category models
 * @since 4.2.0
 */
export interface RendererUnavailable {
  readonly _tag: "RendererUnavailable"
  readonly renderer: ThreeRenderer.RendererKind
  readonly reason: string
}

/**
 * What the canvas mount reports. Each report is plain data.
 *
 * @stability experimental
 * @category models
 * @since 4.2.0
 */
export type Report<Events> = Emitted<Events> | RendererReady | RendererUnavailable

/**
 * The canvas mount's args: the scene's props, the renderer and its
 * settings.
 *
 * @stability experimental
 * @category models
 * @since 4.2.0
 */
export interface Args<Props> {
  readonly props: Props
  readonly renderer: ThreeRenderer.RendererKind
  readonly settings: ThreeRenderer.Settings
}

/**
 * Options for `make`: how the canvas runs its scene.
 *
 * @stability experimental
 * @category models
 * @since 4.2.0
 */
export type MakeOptions<V extends View.Elements> =
  & ThreeHost.VocabularyOption<V>
  & Pick<ThreeHost.LayerOptions, "mode" | "interaction" | "warn">
  & {
    /**
     * Makes the camera each canvas starts with, until the scene marks one
     * with `makeDefault`. A perspective camera 8 units in front of the
     * origin by default.
     */
    readonly camera?: (() => THREE.Camera) | undefined
  }

/** The options argument of `make`: optional unless the scene's vocabulary must be given. */
type OptionsArgument<V extends View.Elements, Options> = {} extends ThreeHost.VocabularyOption<V>
  ? [options?: Options | undefined]
  : [options: Options]

/** The services the canvas provides to the scene, which the page doesn't. */
type Provided =
  | Three.Host
  | FrameLoop.FrameLoop
  | Viewport.Viewport
  | Interaction.Interaction
  | ThreeHost.Runtime
  | ThreeRenderer.ThreeRenderer

/** Canvases mounted so far, to give each scene root a path of its own. */
let mounted = 0

/** `cause` with its failures as defects, since a mount's stream can't fail. */
const asDefects = (cause: Cause.Cause<unknown>): Cause.Cause<never> =>
  Cause.fromReasons(
    cause.reasons.map((reason) => Cause.isFailReason(reason) ? Cause.makeDieReason(reason.error) : reason)
  ) as Cause.Cause<never>

/**
 * Defines the mount that embeds `scene` in a page. Issue it with `view`, or
 * on a canvas with `h.canvas.onMount(SceneCanvas({ props, renderer, settings }))`.
 *
 * **Details**
 *
 * A scene written in a vocabulary made with `Three.make` needs that
 * vocabulary as the `vocabulary` option, which is checked against the
 * scene's: the canvas's host constructs the scene's elements from its
 * catalog. Otherwise the option is `Three`, and may be left out.
 *
 * **Gotchas**
 *
 * The renderer is read once: a canvas that had a WebGL context can't get a
 * WebGPU one, so another renderer needs a new canvas, which a new `key`
 * gives. Props and settings apply as they change.
 *
 * @stability experimental
 * @category constructors
 * @since 4.2.0
 */
export const make = <
  const Name extends string,
  SceneName extends string,
  Props,
  Model,
  Msg,
  Events,
  R,
  V extends View.Elements
>(
  name: Name,
  scene:
    & Component.Members<SceneName, Props, Model, Msg, Events, R, V, any>
    & ThreeHost.ThreeRoot<V>,
  ...[options]: OptionsArgument<V, MakeOptions<V>>
): Mount.Factory<Args<Props>, Report<Events>, HTMLCanvasElement, Exclude<R, Provided>> =>
  Mount.makeStream(
    name,
    {
      args: {
        props: (scene as Component.Members<SceneName, Props, Model, Msg, Events, R, V, any>).props,
        renderer: ThreeRenderer.RendererKind,
        settings: ThreeRenderer.Settings
      }
    },
    (canvas: HTMLCanvasElement, initial, changes) =>
      Stream.callback<Report<Events>, never, any>((queue) =>
        Effect.gen(function*() {
          const args = initial as unknown as Args<Props>
          const context = yield* Layer.build(
            ThreeHost.layerFromCanvas(canvas, {
              vocabulary: options?.vocabulary ?? Three,
              renderer: args.renderer,
              settings: args.settings,
              camera: options?.camera?.(),
              mode: options?.mode,
              interaction: options?.interaction,
              warn: options?.warn,
              // A renderer that throws fails the mount, as a failed scene does.
              onRenderError: (error) => Queue.failCauseUnsafe(queue, Cause.die(error))
            })
          ).pipe(
            Effect.catchTag("RendererUnavailable", (error) =>
              Effect.sync(() => {
                const unavailable: RendererUnavailable = {
                  _tag: "RendererUnavailable",
                  renderer: error.renderer,
                  reason: error.reason
                }
                Queue.offerUnsafe(queue, unavailable)
                return undefined
              }))
          )
          if (context === undefined) return
          const rendering = Context.get(context, ThreeRenderer.ThreeRenderer)
          const runtime = Context.get(context, ThreeHost.Runtime)
          const ready: RendererReady = { _tag: "RendererReady", backend: rendering.backend }
          Queue.offerUnsafe(queue, ready)

          const root = yield* Effect.provideContext(
            // The page's view rendered the props, so they're a plain value.
            Renderer.mount(scene as any, args.props as Component.PropsInput<Props>, runtime.scene, {
              key: `${name}-${++mounted}`,
              // The page owns the document's head.
              head: false,
              onEmit: (event: Events) => {
                const emitted: Emitted<Events> = { _tag: "Emitted", event }
                Queue.offerUnsafe(queue, emitted)
              },
              // `Renderer.mount` reports the root's own failure only here: fail
              // the mount with it, so the HTML component that rendered the
              // canvas fails as it does for any mount.
              // It shows nothing: a text node, which every Three.js host ignores.
              fallback: (failure: { readonly cause: Cause.Cause<unknown> }) => {
                Queue.failCauseUnsafe(queue, asDefects(failure.cause))
                return View.text("")
              }
            }),
            context
          )

          // New props and settings, as the page renders them.
          yield* Effect.forkScoped(
            Stream.runForEach(changes, (next) =>
              Effect.sync(() => {
                const { props, settings } = next as unknown as Args<Props>
                ThreeRenderer.applySettings(rendering.renderer, settings)
                runtime.loop.invalidate()
                ;(root as Renderer.Root<Model, Msg, Props>).setProps(props)
              }))
          )
        })
      )
  ) as any

type ArgsOf<F> = F extends Mount.Factory<infer A, any, any, any> ? A : never

type EventsOf<F> = F extends Mount.Factory<any, Report<infer E>, any, any> ? E : never

type RequirementsOf<F> = F extends Mount.Factory<any, any, any, infer R> ? R : never

/**
 * Options for `view`: the scene's props, the renderer, and how reports
 * become messages.
 *
 * @stability experimental
 * @category models
 * @since 4.2.0
 */
export interface ViewOptions<Msg, Props, Events> {
  readonly props: Props
  /** Which renderer draws. `"webgl"` by default. */
  readonly renderer?: ThreeRenderer.RendererKind | undefined
  /** The renderer's settings. Three.js's defaults by default. */
  readonly settings?: ThreeRenderer.Settings | undefined
  /** Maps what the scene emits to a message, or to `undefined` for none. */
  readonly onEmit?: ((event: Events) => Msg | undefined) | undefined
  /** Maps the renderer starting to a message, or to `undefined` for none. */
  readonly onReady?: ((ready: RendererReady) => Msg | undefined) | undefined
  /** Maps a renderer that couldn't start to a message, or to `undefined` for none. */
  readonly onUnavailable?: ((unavailable: RendererUnavailable) => Msg | undefined) | undefined
}

/**
 * Returns the `<canvas>` builder with `canvas` mounted on it, reporting
 * through the options' handlers. Chain a `key`, attributes and styles on
 * the builder it returns.
 *
 * **Gotchas**
 *
 * The renderer can't change on a canvas: key the canvas by the renderer, so
 * that a new choice gets a new canvas.
 *
 * @stability experimental
 * @category views
 * @since 4.2.0
 */
export const view = <
  Msg,
  F extends Mount.Factory<any, any, HTMLCanvasElement, any>
>(
  h: { readonly canvas: Canvas.CanvasElement<Msg> },
  canvas: F,
  options: ViewOptions<NoInfer<Msg>, ArgsOf<F>["props"], EventsOf<F>>
): Canvas.CanvasElement<Msg, RequirementsOf<F>> => {
  const args: Args<unknown> = {
    props: options.props,
    renderer: options.renderer ?? "webgl",
    settings: options.settings ?? {}
  }
  return h.canvas.onMount(
    (canvas as unknown as Mount.Factory<Args<unknown>, Report<unknown>, HTMLCanvasElement>)(args).pipe(
      Mount.map((report) => {
        const message = report._tag === "Emitted"
          ? options.onEmit?.(report.event as EventsOf<F>)
          : report._tag === "RendererReady"
          ? options.onReady?.(report)
          : options.onUnavailable?.(report)
        return message ?? Component.noop
      })
    )
  ) as any
}
