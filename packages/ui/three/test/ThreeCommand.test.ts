/**
 * Ref Commands on the objects elements render to, run from `update` with
 * their results back as messages, and `invalidate`.
 */
import { FrameLoop, Three, ThreeCommand } from "@effect/ui-three"
import { ThreeTest } from "@effect/ui-three/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect, Option, Schema } from "effect"
import type { Renderer } from "effect/ui"
import { UiSchema } from "effect/ui"
import * as THREE from "three"

const Vec3 = Schema.Struct({
  x: Schema.Number,
  y: Schema.Number,
  z: Schema.Number
})

const Cube = Three.ref("Cube", "mesh")
const Anchor = Three.ref("Anchor", "group")
const Behind = Three.ref("Behind", "group")
const Missing = Three.ref("Missing", "mesh")

const Target = Schema.Literals(["cube", "anchor", "behind", "missing"])

/** Issues `command` on the ref `target` names. Refs are invariant, so each is passed on its own. */
const on = <A>(
  target: typeof Target.Type,
  command: <N extends THREE.Object3D>(ref: Renderer.Ref<N>) => A
): A =>
  target === "cube"
    ? command(Cube)
    : target === "anchor"
    ? command(Anchor)
    : target === "behind"
    ? command(Behind)
    : command(Missing)

const Message = UiSchema.TaggedEnum({
  Measure: { target: Target },
  Measured: { min: Schema.NullOr(Vec3), center: Schema.NullOr(Vec3), size: Schema.NullOr(Vec3) },
  Project: { target: Target },
  Projected: { x: Schema.Number, y: Schema.Number, visible: Schema.Boolean },
  Turn: { target: Target },
  Turned: { found: Schema.Boolean },
  Redraw: {},
  Look: { through: Schema.Boolean }
})

const Model = Schema.Struct({
  log: Schema.Array(Schema.Unknown),
  through: Schema.Boolean
})

const log = ($: { readonly model: typeof Model.Type }, entry: unknown) => ({
  ...$.model,
  log: [...$.model.log, entry]
})

const Probe = Three.component({
  name: "Probe",
  model: Model,
  message: Message
}).make({
  init: () => ({ log: [], through: false }),
  update: {
    Measure: ($, { target }) =>
      $.run(on(target, (ref) =>
        ThreeCommand.measure(ref, (bounds) =>
          Message.Measured({
            min: Option.getOrNull(Option.map(bounds, (b) => b.min)),
            center: Option.getOrNull(Option.map(bounds, (b) => b.center)),
            size: Option.getOrNull(Option.map(bounds, (b) => b.size))
          })))),
    Project: ($, { target }) =>
      $.run(on(target, (ref) =>
        ThreeCommand.project(ref, (projection) =>
          Option.match(projection, {
            onNone: () => Message.Projected({ x: -1, y: -1, visible: false }),
            onSome: ({ visible, x, y }) => Message.Projected({ x, y, visible })
          })))),
    Turn: ($, { target }) =>
      $.run(
        on(target, (ref) => ThreeCommand.lookAt(ref, { x: 0, y: 0, z: 8 }, ({ found }) => Message.Turned({ found })))
      ),
    Redraw: ($) => $.run(ThreeCommand.invalidate()),
    Look: ($, { through }) => ({ ...$.model, through }),
    Measured: log,
    Projected: log,
    Turned: log
  },
  view: (h, model) =>
    h.group(
      h.mesh.ref(Cube).props({ name: "cube", position: [2, 0, 0] }).children(h.boxGeometry),
      h.group.ref(Anchor).props({ name: "anchor", position: [0, 1, 0] }),
      h.group.ref(Behind).props({ name: "behind", position: [0, 0, 12] }),
      // A camera straight in front of the cube, once marked.
      model.through
        ? h.perspectiveCamera.props({ name: "front", position: [2, 0, 4] }).makeDefault()
        : null
    )
})

const setup = Effect.gen(function*() {
  const app = yield* ThreeTest.mount(Probe, {})
  const send = (message: typeof Message.Type) => Effect.andThen(Effect.sync(() => app.root.send(message)), app.settle)
  const last = () => app.root.model()!.log.at(-1)
  return { ...app, send, last }
})

/** Counts the frames that draw. */
const countDraws = (loop: FrameLoop.FrameLoopShape) => {
  let draws = 0
  loop.add(() => {
    draws++
  }, { stage: FrameLoop.Render, invalidate: "never" })
  return () => draws
}

describe("ThreeCommand", () => {
  describe("measure", () => {
    it.effect("gives an object's bounds in world space", () =>
      Effect.gen(function*() {
        const { last, send } = yield* setup
        yield* send(Message.Measure({ target: "cube" }))
        assert.deepStrictEqual(last(), {
          _tag: "Measured",
          min: { x: 1.5, y: -0.5, z: -0.5 },
          center: { x: 2, y: 0, z: 0 },
          size: { x: 1, y: 1, z: 1 }
        })
      }).pipe(Effect.scoped))

    it.effect("gives the world position of an object with nothing to bound", () =>
      Effect.gen(function*() {
        const { last, send } = yield* setup
        yield* send(Message.Measure({ target: "anchor" }))
        assert.deepStrictEqual(last(), {
          _tag: "Measured",
          min: { x: 0, y: 1, z: 0 },
          center: { x: 0, y: 1, z: 0 },
          size: { x: 0, y: 0, z: 0 }
        })
      }).pipe(Effect.scoped))

    it.effect("gives none for a ref whose element isn't rendered", () =>
      Effect.gen(function*() {
        const { last, send } = yield* setup
        yield* send(Message.Measure({ target: "missing" }))
        assert.deepStrictEqual(last(), { _tag: "Measured", min: null, center: null, size: null })
      }).pipe(Effect.scoped))
  })

  describe("project", () => {
    it.effect("projects an object's center onto the screen, in CSS pixels", () =>
      Effect.gen(function*() {
        const { last, send } = yield* setup
        yield* send(Message.Project({ target: "cube" }))
        const projected = last() as { readonly x: number; readonly y: number; readonly visible: boolean }
        // The default camera sits at z = 8 with a 50° view on an 800 × 800 viewport.
        const half = 8 * Math.tan(THREE.MathUtils.degToRad(25))
        assert.closeTo(projected.x, (2 / half + 1) / 2 * 800, 1e-6)
        assert.closeTo(projected.y, 400, 1e-6)
        assert.isTrue(projected.visible)
      }).pipe(Effect.scoped))

    it.effect("projects through the camera marked with makeDefault", () =>
      Effect.gen(function*() {
        const { last, send } = yield* setup
        yield* send(Message.Look({ through: true }))
        yield* send(Message.Project({ target: "cube" }))
        const projected = last() as { readonly x: number; readonly y: number; readonly visible: boolean }
        assert.closeTo(projected.x, 400, 1e-6)
        assert.closeTo(projected.y, 400, 1e-6)
        assert.isTrue(projected.visible)
      }).pipe(Effect.scoped))

    it.effect("reports a center behind the camera as not visible", () =>
      Effect.gen(function*() {
        const { last, send } = yield* setup
        // Straight behind the default camera, so it projects into the middle of the screen.
        yield* send(Message.Project({ target: "behind" }))
        assert.isFalse((last() as { readonly visible: boolean }).visible)
      }).pipe(Effect.scoped))

    it.effect("gives none for a ref whose element isn't rendered", () =>
      Effect.gen(function*() {
        const { last, send } = yield* setup
        yield* send(Message.Project({ target: "missing" }))
        assert.deepStrictEqual(last(), { _tag: "Projected", x: -1, y: -1, visible: false })
      }).pipe(Effect.scoped))
  })

  describe("lookAt", () => {
    it.effect("turns an object to face a point, and asks for a frame", () =>
      Effect.gen(function*() {
        const { frame, last, loop, scene, send } = yield* setup
        const draws = countDraws(loop)
        yield* frame()
        assert.strictEqual(draws(), 1)
        const cube = scene.getObjectByName("cube")!
        assert.isTrue(cube.quaternion.equals(new THREE.Quaternion()))
        yield* send(Message.Turn({ target: "cube" }))
        assert.deepStrictEqual(last(), { _tag: "Turned", found: true })
        assert.isFalse(cube.quaternion.equals(new THREE.Quaternion()))
        yield* frame()
        assert.strictEqual(draws(), 2)
      }).pipe(Effect.scoped))

    it.effect("reports a ref whose element isn't rendered", () =>
      Effect.gen(function*() {
        const { last, send } = yield* setup
        yield* send(Message.Turn({ target: "missing" }))
        assert.deepStrictEqual(last(), { _tag: "Turned", found: false })
      }).pipe(Effect.scoped))
  })

  describe("invalidate", () => {
    it.effect("asks for a frame without a message", () =>
      Effect.gen(function*() {
        const { frame, loop, root, send } = yield* setup
        const draws = countDraws(loop)
        yield* frame()
        yield* frame()
        assert.strictEqual(draws(), 1)
        yield* send(Message.Redraw())
        yield* frame()
        assert.strictEqual(draws(), 2)
        assert.deepStrictEqual(root.model()!.log, [])
      }).pipe(Effect.scoped))
  })
})
