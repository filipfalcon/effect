/**
 * Pointer input through a real raycast: who gets an event, clicks, capture,
 * coalesced moves, hover, payloads, and the handlers the host keeps.
 */
import { FrameLoop, Interaction, Three, ThreeHost, ThreeSubscription, Viewport } from "@effect/ui-three"
import { ThreeTest } from "@effect/ui-three/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { UiSchema } from "effect/ui"
import type * as View from "effect/ui/View"
import * as THREE from "three"
import { vi } from "vitest"

const Message = UiSchema.TaggedEnum({
  Go: { step: Schema.Number },
  Saw: { what: Schema.String }
})

type Msg = typeof Message.Type
type H = Three.H<Msg>
type Saw = (what: string) => Msg
type Step = (h: H, saw: Saw) => View.Content<Msg>

/** Renders the step its Model names and logs what its handlers saw. */
const probe = (steps: ReadonlyArray<Step>) =>
  Three.component({
    name: "Probe",
    model: Schema.Struct({ step: Schema.Number, log: Schema.Array(Schema.String) }),
    message: Message
  }).make({
    init: () => ({ step: 0, log: [] }),
    update: {
      Go: ($, { step }) => $.evolve({ step }),
      Saw: ($, { what }) => $.evolve({ log: (log) => [...log, what] })
    },
    subscriptions: () => [ThreeSubscription.onPointerMissed(Message.Saw({ what: "missed" }))],
    view: (h, model) => steps[model.step]!(h, (what) => Message.Saw({ what }))
  })

const setup = Effect.fnUntraced(function*(steps: ReadonlyArray<Step>) {
  const app = yield* ThreeTest.mount(probe(steps), {})
  const log = () => app.root.model()!.log
  const go = (step: number) => Effect.andThen(Effect.sync(() => app.root.send(Message.Go({ step }))), app.settle)
  return { ...app, log, go }
})

/** A unit box named and keyed `name` at `x`, `z`, scaled by `scale`. */
const box = <M>(h: Three.H<M>, name: string, x = 0, z = 0, scale = 1) =>
  h.mesh.key(name).props({ name, position: [x, 0, z], scale })

/** Counts the raycasts against objects. */
const spyRaycasts = () => vi.spyOn(THREE.Raycaster.prototype, "intersectObjects")

describe("Interaction", () => {
  describe("who gets an event", () => {
    it.effect("gives it to the innermost element with a handler, and only that one", () =>
      Effect.gen(function*() {
        const { log, pointer, settle } = yield* setup([
          (h, saw) =>
            h.group.props({ name: "outer" }).on("click", saw("outer")).children(
              box(h, "inner", -2).on("click", saw("inner")).children(h.boxGeometry),
              box(h, "plain", 2).children(h.boxGeometry)
            )
        ])
        pointer.click("inner")
        pointer.click("plain")
        yield* settle
        assert.deepStrictEqual(log(), ["inner", "outer"])
      }).pipe(Effect.scoped))

    it.effect("lets a handler that returns undefined take the event anyway", () =>
      Effect.gen(function*() {
        const { log, pointer, settle } = yield* setup([
          (h, saw) =>
            h.group.on("click", saw("outer")).children(
              box(h, "quiet").on("click", () => undefined).children(h.boxGeometry)
            )
        ])
        pointer.click("quiet")
        yield* settle
        assert.deepStrictEqual(log(), [])
      }).pipe(Effect.scoped))

    it.effect("lets the nearest hit decide, even when it has no handler for the event", () =>
      Effect.gen(function*() {
        const { log, pointer, settle } = yield* setup([
          (h, saw) =>
            h.group(
              box(h, "front", 0, 2).on("pointerenter", saw("enter")).children(h.boxGeometry),
              box(h, "back").on("click", saw("back")).children(h.boxGeometry)
            )
        ])
        assert.throws(() => pointer.click("back"), /covered by "front"/)
        assert.isFalse(pointer.send({ type: "click", ndc: { x: 0, y: 0 } }))
        yield* settle
        assert.notInclude(log(), "back")
      }).pipe(Effect.scoped))

    it.effect("doesn't count a handler set to undefined", () =>
      Effect.gen(function*() {
        const { log, pointer, settle } = yield* setup([
          (h, saw) =>
            h.group(
              box(h, "front", 0, 2).on("click", undefined as never).children(h.boxGeometry),
              box(h, "back").on("click", saw("back")).children(h.boxGeometry)
            )
        ])
        pointer.click("back")
        yield* settle
        assert.deepStrictEqual(log(), ["back"])
      }).pipe(Effect.scoped))

    it.effect("gives no events to a node that isn't in the scene graph", () =>
      Effect.gen(function*() {
        const { log, pointer, settle } = yield* setup([
          (h, saw) =>
            box(h, "b").on("click", saw("mesh")).children(
              h.boxGeometry,
              // The types refuse events on a material.
              (h.meshBasicMaterial as unknown as typeof h.mesh).on("click", saw("material"))
            )
        ])
        pointer.click("b")
        yield* settle
        assert.deepStrictEqual(log(), ["mesh"])
      }).pipe(Effect.scoped))
  })

  describe("clicks", () => {
    it.effect("clicks only when the pointer stayed within a few pixels of the press", () =>
      Effect.gen(function*() {
        const { log, pointer, settle } = yield* setup([
          (h, saw) => box(h, "big", 0, 0, 3).on("click", saw("click")).children(h.boxGeometry)
        ])
        const at = pointer.ndcOf("big")
        const press = (dx: number) => {
          // `dx` CSS pixels to the right, on an 800 pixel wide viewport.
          const to = { x: at.x + dx / 400, y: at.y }
          pointer.send({ type: "pointerdown", ndc: at })
          pointer.send({ type: "pointerup", ndc: to })
          return pointer.send({ type: "click", ndc: to })
        }
        assert.isFalse(press(20), "a drag doesn't click")
        assert.isTrue(press(5))
        yield* settle
        assert.deepStrictEqual(log(), ["click"])
      }).pipe(Effect.scoped))

    it.effect("takes the click distance from the interaction option", () =>
      Effect.gen(function*() {
        const app = yield* ThreeTest.mount(
          probe([(h, saw) => box(h, "big", 0, 0, 3).on("click", saw("click")).children(h.boxGeometry)]),
          {},
          { interaction: { clickDistance: 30 } }
        )
        const at = app.pointer.ndcOf("big")
        const to = { x: at.x + 20 / 400, y: at.y }
        app.pointer.send({ type: "pointerdown", ndc: at })
        app.pointer.send({ type: "pointerup", ndc: to })
        assert.isTrue(app.pointer.send({ type: "click", ndc: to }))
      }).pipe(Effect.scoped))

    it.effect("sends a click no element gets to onPointerMissed", () =>
      Effect.gen(function*() {
        const { log, pointer, settle } = yield* setup([
          (h, saw) => box(h, "b").on("click", saw("b")).children(h.boxGeometry)
        ])
        pointer.send({ type: "click", ndc: { x: 0.9, y: 0.9 } })
        pointer.click("b")
        yield* settle
        assert.deepStrictEqual(log(), ["missed", "b"])
      }).pipe(Effect.scoped))

    it.effect("sends no missed click to a kept child that isn't drawn", () =>
      Effect.gen(function*() {
        const misses: Array<string> = []
        const Kept = Three.component({ name: "Kept", model: Schema.Null, message: Schema.Never }).make({
          init: () => null,
          update: (model) => model,
          subscriptions: () => [
            ThreeSubscription.onPointerMissed<never>(() => {
              misses.push("kept")
              return undefined
            })
          ],
          view: (h) => h.group
        })
        const Keeping = Three.component({ name: "Keeping", model: Schema.Number, message: Schema.Number }).make({
          init: () => 0,
          update: (_, step) => step,
          view: (h, step) => h.group(step === 0 ? h.keepAlive((s) => Kept(s, { key: "k" })) : h.keepAlive(() => null))
        })
        const { pointer, root, settle } = yield* ThreeTest.mount(Keeping, {})
        const away = { type: "click", ndc: { x: 0.9, y: 0.9 } } as const
        pointer.send(away)
        root.send(1)
        yield* settle
        pointer.send(away)
        assert.deepStrictEqual(misses, ["kept"])
      }).pipe(Effect.scoped))
  })

  describe("capture", () => {
    it.effect("keeps a pointer's moves and release with the element that took the press", () =>
      Effect.gen(function*() {
        const { log, pointer, settle } = yield* setup([
          (h, saw) =>
            box(h, "handle")
              .on("pointerdown", saw("down"))
              .on("pointermove", (p) => saw(p.hit === null ? "move off" : "move on"))
              .on("pointerup", (p) => saw(p.hit === null ? "up off" : "up on"))
              .children(h.boxGeometry)
        ])
        const away = { x: 0.9, y: 0.9 }
        pointer.drag("handle", away)
        // Released: a move away reaches no one.
        pointer.send({ type: "pointermove", ndc: away })
        yield* settle
        assert.deepStrictEqual(log(), ["down", "move off", "up off"])
      }).pipe(Effect.scoped))

    it.effect("ends a capture with pointercancel to its element only, and no pointerup", () =>
      Effect.gen(function*() {
        const { log, pointer, settle } = yield* setup([
          (h, saw) =>
            h.group(
              box(h, "handle")
                .on("pointerdown", saw("down"))
                .on("pointercancel", saw("cancel"))
                .on("pointerup", saw("up"))
                .on("click", saw("click"))
                .children(h.boxGeometry),
              box(h, "under", 0, -2, 3).on("pointerup", saw("under up")).children(h.boxGeometry)
            )
        ])
        const at = pointer.ndcOf("handle")
        pointer.send({ type: "pointerdown", ndc: at })
        assert.isTrue(pointer.send({ type: "pointercancel", ndc: at }))
        // No capture left: another cancel reaches no one.
        assert.isFalse(pointer.send({ type: "pointercancel", ndc: at }))
        yield* settle
        assert.deepStrictEqual(log(), ["down", "cancel"])
      }).pipe(Effect.scoped))
  })

  describe("kept alive", () => {
    it.effect("never hits a subtree parked out of the scene", () =>
      Effect.gen(function*() {
        const Parked = Three.component({ name: "Parked", model: Schema.Null, message: Schema.Never }).make({
          init: () => null,
          update: (model) => model,
          view: (h) =>
            h.mesh.props({ name: "front", position: [0, 0, 2] })
              .on("click", () => undefined)
              .children(h.boxGeometry)
        })
        const hits: Array<string> = []
        const Keeping = Three.component({ name: "Keeping", model: Schema.Number, message: Schema.Number }).make({
          init: () => 0,
          update: (_, step) => step,
          view: (h, step) =>
            h.group(
              step === 0 ? h.keepAlive((s) => Parked(s, { key: "p" })) : h.keepAlive(() => null),
              box(h, "back").on("click", () => {
                hits.push("back")
                return undefined
              }).children(h.boxGeometry)
            )
        })
        const { pointer, root, settle } = yield* ThreeTest.mount(Keeping, {})
        assert.throws(() => pointer.click("back"), /covered by "front"/)
        root.send(1)
        yield* settle
        pointer.click("back")
        assert.deepStrictEqual(hits, ["back"])
      }).pipe(Effect.scoped))
  })

  describe("preventDefault", () => {
    it.effect("cancels the default as the element's options say", () =>
      Effect.gen(function*() {
        const { pointer } = yield* setup([
          (h, saw) =>
            h.group(
              box(h, "message", -2)
                .on("contextmenu", saw("menu"), { preventDefault: true })
                .children(h.boxGeometry),
              box(h, "silent", 0)
                .on("contextmenu", () => undefined, { preventDefault: true })
                .children(h.boxGeometry),
              box(h, "always", 2)
                .on("contextmenu", () => undefined, { preventDefault: "always" })
                .children(h.boxGeometry)
            )
        ])
        const prevented = (name: string) => {
          let cancelled = false
          pointer.send({
            type: "contextmenu",
            ndc: pointer.ndcOf(name),
            button: 2,
            prevent: () => {
              cancelled = true
            }
          })
          return cancelled
        }
        assert.isTrue(prevented("message"))
        assert.isFalse(prevented("silent"))
        assert.isTrue(prevented("always"))
      }).pipe(Effect.scoped))
  })

  describe("moves", () => {
    it.effect("raycasts the first move of a frame at once and the latest of the rest in Input", () =>
      Effect.gen(function*() {
        const { frame, log, pointer, settle } = yield* setup([
          (h, saw) =>
            box(h, "pad", 0, 0, 3)
              .on("pointermove", (p) => saw(`move ${p.ndc.x}`))
              .children(h.boxGeometry)
        ])
        for (const x of [0, 0.01, 0.02]) {
          pointer.send({ type: "pointermove", ndc: { x, y: 0 } })
        }
        yield* settle
        assert.deepStrictEqual(log(), ["move 0"])
        yield* frame(16)
        assert.deepStrictEqual(log(), ["move 0", "move 0.02"])
      }).pipe(Effect.scoped))

    it.effect("checks hover again when an object moves away under a still pointer", () =>
      Effect.gen(function*() {
        const { frame, go, log, pointer, settle } = yield* setup([
          (h, saw) =>
            box(h, "b").on("pointerenter", saw("enter")).on("pointerleave", saw("leave")).children(h.boxGeometry),
          (h, saw) =>
            box(h, "b", 3).on("pointerenter", saw("enter")).on("pointerleave", saw("leave")).children(h.boxGeometry)
        ])
        pointer.hover("b")
        yield* settle
        yield* go(1)
        yield* frame(16)
        assert.deepStrictEqual(log(), ["enter", "leave"])
      }).pipe(Effect.scoped))

    it.effect("doesn't raycast a move while no element listens for moves or hover", () =>
      Effect.gen(function*() {
        const { go, pointer } = yield* setup([
          (h, saw) =>
            h.group(
              box(h, "b", -2).on("pointerenter", saw("enter")).children(h.boxGeometry),
              box(h, "c", 2).on("click", saw("c")).children(h.boxGeometry)
            ),
          (h, saw) =>
            h.group(
              box(h, "b", -2).children(h.boxGeometry),
              box(h, "c", 2).on("click", saw("c")).children(h.boxGeometry)
            )
        ])
        const raycasts = spyRaycasts()
        try {
          pointer.send({ type: "pointermove", ndc: { x: 0, y: 0 } })
          assert.strictEqual(raycasts.mock.calls.length, 1)
          yield* go(1)
          raycasts.mockClear()
          pointer.send({ type: "pointermove", ndc: { x: 0.1, y: 0 } })
          assert.strictEqual(raycasts.mock.calls.length, 0)
        } finally {
          raycasts.mockRestore()
        }
      }).pipe(Effect.scoped))
  })

  describe("handlers", () => {
    it.effect("drops the handlers of an object the host disposed", () =>
      Effect.gen(function*() {
        const { go, pointer } = yield* setup([
          (h, saw) =>
            h.group(
              box(h, "b", -2).on("pointerenter", saw("enter")).children(h.boxGeometry),
              box(h, "c", 2).on("click", saw("c")).children(h.boxGeometry)
            ),
          (h, saw) => h.group(box(h, "c", 2).on("click", saw("c")).children(h.boxGeometry))
        ])
        yield* go(1)
        const raycasts = spyRaycasts()
        try {
          pointer.send({ type: "pointermove", ndc: { x: 0, y: 0 } })
          assert.strictEqual(raycasts.mock.calls.length, 0)
        } finally {
          raycasts.mockRestore()
        }
      }).pipe(Effect.scoped))

    it("refuses a host that ThreeHost.makeHost didn't make", () => {
      const host = { ...ThreeHost.makeHost(Three) }
      assert.throws(
        () =>
          Interaction.make({
            host,
            scene: new THREE.Scene(),
            camera: () => new THREE.PerspectiveCamera(),
            loop: FrameLoop.make(),
            viewport: Viewport.make()
          }),
        /^Interaction\.make: the host wasn't made by ThreeHost\.makeHost$/
      )
    })
  })

  describe("payloads", () => {
    it.effect("reports where the ray hit and the pointer's state", () =>
      Effect.gen(function*() {
        const clicks: Array<Three.PointerPayload> = []
        const wheels: Array<Three.WheelPayload> = []
        const { pointer } = yield* setup([
          (h, saw) =>
            box(h, "b")
              .on("click", (p) => {
                clicks.push(p)
                return saw("click")
              })
              .on("wheel", (p) => {
                wheels.push(p)
                return saw("wheel")
              })
              .children(h.boxGeometry)
        ])
        pointer.click("b", { shift: true, pointerId: 7 })
        pointer.send({ type: "wheel", ndc: pointer.ndcOf("b"), deltaY: 100 })
        const [click] = clicks
        assert.closeTo(click!.hit.distance, 7.5, 1e-9)
        assert.deepStrictEqual(click!.hit.normal, { x: 0, y: 0, z: 1 })
        assert.isNotNull(click!.hit.uv)
        assert.isNotNull(click!.hit.faceIndex)
        assert.isNull(click!.hit.instanceId)
        assert.strictEqual(click!.hit.object, "b")
        assert.isTrue(click!.shift)
        assert.strictEqual(click!.pointerId, 7)
        assert.strictEqual(click!.pointerType, "mouse")
        assert.closeTo(click!.ray.origin.z, 8, 1e-9)
        assert.closeTo(click!.ray.direction.z, -1, 1e-9)
        assert.strictEqual(wheels[0]!.deltaY, 100)
      }).pipe(Effect.scoped))

    it.effect("takes a ray instead of a screen position", () =>
      Effect.gen(function*() {
        const { log, pointer, settle } = yield* setup([
          (h, saw) => box(h, "b").on("click", saw("click")).children(h.boxGeometry)
        ])
        assert.isTrue(pointer.send({
          type: "click",
          ray: { origin: { x: 0, y: 0, z: 20 }, direction: { x: 0, y: 0, z: -1 } }
        }))
        yield* settle
        assert.deepStrictEqual(log(), ["click"])
      }).pipe(Effect.scoped))

    it.effect("narrows the hits with the filter option", () =>
      Effect.gen(function*() {
        const app = yield* ThreeTest.mount(
          probe([
            (h, saw) =>
              h.group(
                box(h, "front", 0, 2).on("click", saw("front")).children(h.boxGeometry),
                box(h, "back").on("click", saw("back")).children(h.boxGeometry)
              )
          ]),
          {},
          { interaction: { filter: (hits) => hits.filter((hit) => hit.object.name !== "front") } }
        )
        app.pointer.click("back")
        yield* app.settle
        assert.deepStrictEqual(app.root.model()!.log, ["back"])
      }).pipe(Effect.scoped))
  })
})
