import { FrameLoop, Three } from "@effect/ui-three"
import { Effect, Schema } from "effect"
import { UiSchema } from "effect/ui"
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

export const SpinnersMessage = UiSchema.TaggedEnum({
  ClickedCube: { id: Schema.Number },
  EnteredCube: { id: Schema.Number },
  LeftCube: { id: Schema.Number }
})

export const SpinnersEvents = UiSchema.TaggedEnum({
  Picked: { id: Schema.Number }
})

/** The selected cube is hot pink, the hovered one orange, the rest royal blue. */
export const colorOf = (
  model: { readonly selected: number | null; readonly hovered: number | null },
  id: number
): string => model.selected === id ? "hotpink" : model.hovered === id ? "orange" : "royalblue"

/**
 * A row of `count` cubes, each spun by its own `Spin` step at `speed`. A
 * click selects a cube and emits `Picked`; hovering one colours it.
 */
export const Spinners = Three.component({
  name: "Spinners",
  props: Schema.Struct({ count: Schema.Number, speed: Schema.Number }),
  model: Schema.Struct({
    selected: Schema.NullOr(Schema.Number),
    hovered: Schema.NullOr(Schema.Number)
  }),
  message: SpinnersMessage,
  events: SpinnersEvents
}).make({
  init: () => ({ selected: null, hovered: null }),
  update: {
    ClickedCube: ($, { id }) => $.evolve({ selected: id }).emit(SpinnersEvents.Picked({ id })),
    EnteredCube: ($, { id }) => $.evolve({ hovered: id }),
    LeftCube: ($, { id }) => $.model.hovered === id ? $.evolve({ hovered: null }) : $.model
  },
  view: (h, model) => {
    const { count, speed } = h.props
    const offset = ((count - 1) * SPACING) / 2
    return h.group(
      ...Array.from({ length: count }, (_, id) =>
        h.mesh
          .key(String(id))
          .props({ name: `cube-${id}`, position: [id * SPACING - offset, 0, 0] })
          .on("click", SpinnersMessage.ClickedCube({ id }))
          .on("pointerenter", SpinnersMessage.EnteredCube({ id }))
          .on("pointerleave", SpinnersMessage.LeftCube({ id }))
          .onMount(Spin({ speed }))
          .children(
            h.boxGeometry.args(1, 1, 1),
            h.meshStandardMaterial.props({ color: colorOf(model, id) })
          ))
    )
  }
})
