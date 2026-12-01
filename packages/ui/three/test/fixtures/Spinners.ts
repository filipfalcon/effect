import { FrameLoop, Three } from "@effect/ui-three"
import { Effect, Schema } from "effect"
import type * as THREE from "three"

/** Rotates its node every frame, without a message per frame. */
export const Spin = FrameLoop.step(
  "Spin",
  { args: { speed: Schema.Number } },
  (node: THREE.Object3D, args) =>
    Effect.succeed((frame) => {
      const { speed } = args()
      node.rotation.x += speed * frame.delta * 0.5
      node.rotation.y += speed * frame.delta
    })
)

const SPACING = 1.6

/** A row of `count` cubes, each spun by its own `Spin` step at `speed`. */
export const Spinners = Three.component({
  name: "Spinners",
  props: Schema.Struct({ count: Schema.Number, speed: Schema.Number }),
  model: Schema.Null,
  message: Schema.Never
}).make({
  init: () => null,
  update: (model) => model,
  view: (h) => {
    const { count, speed } = h.props
    const offset = ((count - 1) * SPACING) / 2
    return h.group(
      ...Array.from({ length: count }, (_, id) =>
        h.mesh
          .key(String(id))
          .props({ name: `cube-${id}`, position: [id * SPACING - offset, 0, 0] })
          .onMount(Spin({ speed }))
          .children(
            h.boxGeometry.args(1, 1, 1),
            h.meshStandardMaterial.props({ color: "royalblue" })
          ))
    )
  }
})
