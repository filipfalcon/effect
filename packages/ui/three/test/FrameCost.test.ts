/**
 * The work one animation frame sends to Three.js when meshes rotate:
 *
 * - `FrameLoop`: each mesh has a `Spin` mount whose step mutates the node.
 *   No message, no `update`, no view, no diff.
 * - `Elm`: the angle lives in the Model and a `Ticked` message per frame
 *   re-runs the view, which the renderer diffs and the host applies.
 */
import { Three } from "@effect/ui-three"
import { ThreeTest } from "@effect/ui-three/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { UiSchema } from "effect/ui"
import type * as THREE from "three"
import { vi } from "vitest"
import { Spinners } from "./fixtures/Spinners.ts"

const N = 50
const FRAMES = 10
const MS = 16
const DELTA = MS / 1000

const meshes = (scene: THREE.Scene) => scene.children[0]!.children

const ElmMessage = UiSchema.TaggedEnum({ Ticked: { delta: Schema.Number } })

const ElmSpinners = Three.component({
  name: "ElmSpinners",
  props: Schema.Struct({ count: Schema.Number }),
  model: Schema.Struct({ angle: Schema.Number }),
  message: ElmMessage
}).make({
  init: () => ({ angle: 0 }),
  update: { Ticked: ($, { delta }) => $.evolve({ angle: (a) => a + delta }) },
  view: (h, { angle }) =>
    h.group(
      ...Array.from({ length: h.props.count }, (_, id) =>
        h.mesh.key(String(id)).props({
          position: [id, 0, 0],
          rotation: [angle * 0.5, angle, 0]
        }))
    )
})

describe("frame cost", () => {
  it.effect("a FrameLoop step reaches Three.js without touching the renderer", () =>
    Effect.gen(function*() {
      const { frame, host, scene } = yield* ThreeTest.mount(Spinners, { count: N, speed: 1 })
      const setProp = vi.spyOn(host, "setProp")
      for (let i = 0; i < FRAMES; i++) yield* frame(MS)
      assert.strictEqual(setProp.mock.calls.length, 0)
      assert.strictEqual(meshes(scene).length, N)
      for (const mesh of meshes(scene)) {
        assert.closeTo(mesh.rotation.y, FRAMES * DELTA, 1e-9)
      }
    }).pipe(Effect.scoped))

  it.effect("an Elm message per frame re-runs the view and applies every rotation", () =>
    Effect.gen(function*() {
      const { host, root, scene, settle } = yield* ThreeTest.mount(ElmSpinners, { count: N })
      const setProp = vi.spyOn(host, "setProp")
      const sets = meshes(scene).map((mesh) => ({
        position: vi.spyOn(mesh.position, "set"),
        rotation: vi.spyOn(mesh.rotation, "set")
      }))
      for (let i = 0; i < FRAMES; i++) {
        root.send(ElmMessage.Ticked({ delta: DELTA }))
        yield* settle
      }
      // Every frame visits both props of every mesh; only the rotation changes.
      assert.strictEqual(setProp.mock.calls.length, FRAMES * N * 2)
      for (const { position, rotation } of sets) {
        assert.strictEqual(position.mock.calls.length, 0)
        assert.strictEqual(rotation.mock.calls.length, FRAMES)
      }
      for (const mesh of meshes(scene)) {
        assert.closeTo(mesh.rotation.y, FRAMES * DELTA, 1e-9)
      }
    }).pipe(Effect.scoped))
})
