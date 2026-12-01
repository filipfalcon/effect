/**
 * The runtime `ThreeHost.layer` builds: the camera marked with `makeDefault`
 * and fitted to the viewport, frames and steps, and the viewport as
 * messages.
 */
import { FrameLoop, Three, ThreeSubscription } from "@effect/ui-three"
import { ThreeTest } from "@effect/ui-three/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { UiSchema } from "effect/ui"
import type * as View from "effect/ui/View"
import * as THREE from "three"
import { Spin } from "./fixtures/Spinners.ts"

/** A view; one that mounts frame steps requires the frame loop. */
type Step = (h: Three.H<number>) => View.Content<number, FrameLoop.FrameLoop>

const stage = (steps: ReadonlyArray<Step>) =>
  Three.component({
    name: "Stage",
    model: Schema.Number,
    message: Schema.Number
  }).make({
    init: () => 0,
    update: (_, step) => step,
    view: (h, step) => steps[step]!(h)
  })

const wide = { size: { width: 800, height: 400 } }

const camera = (h: Three.H<number>, name: string) => h.perspectiveCamera.key(name).props({ name })

/** Counts the frames that draw. */
const countDraws = (loop: FrameLoop.FrameLoopShape) => {
  let draws = 0
  loop.add(() => {
    draws++
  }, { stage: FrameLoop.Render, invalidate: "never" })
  return () => draws
}

describe("runtime", () => {
  describe("camera", () => {
    it.effect("fits the camera it starts with to the viewport and keeps it fitted", () =>
      Effect.gen(function*() {
        const app = yield* ThreeTest.mount(stage([(h) => h.group()]), {}, wide)
        const camera = app.camera() as THREE.PerspectiveCamera
        assert.instanceOf(camera, THREE.PerspectiveCamera)
        assert.strictEqual(camera.aspect, 2)
        app.viewport.set({ width: 300, height: 300 })
        assert.strictEqual(camera.aspect, 1)
      }).pipe(Effect.scoped))

    it.effect("fits a camera marked after the last resize", () =>
      Effect.gen(function*() {
        const { camera: current, root, settle } = yield* ThreeTest.mount(
          stage([
            (h) => h.group(),
            (h) => h.group(camera(h, "close").makeDefault())
          ]),
          {},
          wide
        )
        root.send(1)
        yield* settle
        assert.strictEqual(current().name, "close")
        assert.strictEqual((current() as THREE.PerspectiveCamera).aspect, 2)
      }).pipe(Effect.scoped))

    it.effect("is the camera marked last, until it is unmarked or disposed", () =>
      Effect.gen(function*() {
        const start = new THREE.PerspectiveCamera()
        const { camera: current, root, settle } = yield* ThreeTest.mount(
          stage([
            (h) => h.group(camera(h, "a").makeDefault(), camera(h, "b").makeDefault()),
            (h) => h.group(camera(h, "a").makeDefault(), camera(h, "b").makeDefault(false)),
            (h) => h.group(camera(h, "a").makeDefault(), camera(h, "b").makeDefault()),
            (h) => h.group(camera(h, "a").makeDefault()),
            (h) => h.group(camera(h, "a"))
          ]),
          {},
          { camera: start }
        )
        const go = (step: number) => Effect.andThen(Effect.sync(() => root.send(step)), settle)
        assert.strictEqual(current().name, "b")
        yield* go(1)
        assert.strictEqual(current().name, "a")
        yield* go(2)
        assert.strictEqual(current().name, "b")
        // `b` is disposed.
        yield* go(3)
        assert.strictEqual(current().name, "a")
        yield* go(4)
        assert.strictEqual(current(), start)
      }).pipe(Effect.scoped))

    it.effect("draws when the camera changes", () =>
      Effect.gen(function*() {
        const { frame, loop, root, settle } = yield* ThreeTest.mount(
          stage([
            (h) => h.group(camera(h, "a")),
            (h) => h.group(camera(h, "a").makeDefault())
          ]),
          {}
        )
        const draws = countDraws(loop)
        yield* frame()
        assert.strictEqual(draws(), 1)
        root.send(1)
        yield* settle
        yield* frame()
        assert.strictEqual(draws(), 2)
      }).pipe(Effect.scoped))

    it.effect("leaves a camera that isn't perspective as it is", () =>
      Effect.gen(function*() {
        const start = new THREE.OrthographicCamera(-1, 1, 1, -1)
        const app = yield* ThreeTest.mount(stage([(h) => h.group()]), {}, {
          ...wide,
          camera: start
        })
        app.viewport.set({ width: 300, height: 100 })
        assert.strictEqual(app.camera(), start)
        assert.deepStrictEqual([start.left, start.right, start.top, start.bottom], [-1, 1, 1, -1])
      }).pipe(Effect.scoped))

    it.effect("warns of makeDefault on an object that isn't a camera", () =>
      Effect.gen(function*() {
        const messages: Array<string> = []
        const { camera: current } = yield* ThreeTest.mount(
          stage([(h) => h.group((h.mesh as any).makeDefault())]),
          {},
          { warn: (message) => messages.push(message) }
        )
        assert.deepStrictEqual(messages, ["Three.js: makeDefault on Mesh, which isn't a camera"])
        assert.instanceOf(current(), THREE.PerspectiveCamera)
      }).pipe(Effect.scoped))
  })

  describe("frames", () => {
    it.effect("draws when the scene changes, and not while it is idle", () =>
      Effect.gen(function*() {
        const { frame, loop, root, settle } = yield* ThreeTest.mount(
          stage([
            (h) => h.group(h.mesh.props({ position: [0, 0, 0] })),
            (h) => h.group(h.mesh.props({ position: [1, 0, 0] }))
          ]),
          {}
        )
        const draws = countDraws(loop)
        yield* frame()
        assert.strictEqual(draws(), 1)
        yield* frame()
        assert.strictEqual(draws(), 1)
        root.send(1)
        yield* settle
        yield* frame()
        assert.strictEqual(draws(), 2)
      }).pipe(Effect.scoped))

    it.effect("draws every frame in the always mode", () =>
      Effect.gen(function*() {
        const { frame, loop } = yield* ThreeTest.mount(stage([(h) => h.group()]), {}, { mode: "always" })
        const draws = countDraws(loop)
        yield* frame()
        yield* frame()
        yield* frame()
        assert.strictEqual(draws(), 3)
      }).pipe(Effect.scoped))

    it.effect("runs a step every frame, reading the latest args without a re-render", () =>
      Effect.gen(function*() {
        const { frame, root, scene, settle } = yield* ThreeTest.mount(
          stage([
            (h) => h.group(h.mesh.onMount(Spin({ speed: 1 }))),
            (h) => h.group(h.mesh.onMount(Spin({ speed: 3 })))
          ]),
          {}
        )
        const mesh = scene.children[0]!.children[0]!
        yield* frame(500)
        assert.closeTo(mesh.rotation.y, 0.5, 1e-9)
        root.send(1)
        yield* settle
        yield* frame(500)
        // One step, at the new speed.
        assert.closeTo(mesh.rotation.y, 2, 1e-9)
      }).pipe(Effect.scoped))

    it.effect("fails the component whose step throws", () =>
      Effect.gen(function*() {
        let runs = 0
        const Boom = FrameLoop.step(
          "Boom",
          { args: {} },
          () =>
            Effect.succeed(() => {
              runs++
              throw new Error("boom")
            })
        )
        const { frame, root } = yield* ThreeTest.mount(
          stage([(h) => h.group(h.mesh.onMount(Boom()))]),
          {}
        )
        assert.strictEqual(root.model(), 0)
        yield* frame()
        assert.isUndefined(root.model())
        yield* frame()
        assert.strictEqual(runs, 1)
      }).pipe(Effect.scoped))
  })

  describe("viewport", () => {
    it.effect("sends the size into the Model through onResize", () =>
      Effect.gen(function*() {
        const Message = UiSchema.TaggedEnum({
          Resized: { width: Schema.Number, height: Schema.Number }
        })
        const Sized = Three.component({
          name: "Sized",
          model: Schema.NullOr(
            Schema.Struct({ width: Schema.Number, height: Schema.Number })
          ),
          message: Message
        }).make({
          init: () => null,
          update: {
            Resized: (_, { height, width }) => ({ width, height })
          },
          subscriptions: () => [
            ThreeSubscription.onResize(({ height, width }) => Message.Resized({ width, height }))
          ],
          view: (h) => h.group()
        })
        const { root, settle, viewport } = yield* ThreeTest.mount(Sized, {}, wide)
        assert.deepStrictEqual(root.model(), { width: 800, height: 400 })
        viewport.set({ width: 640, height: 480 })
        yield* settle
        assert.deepStrictEqual(root.model(), { width: 640, height: 480 })
      }).pipe(Effect.scoped))
  })
})
