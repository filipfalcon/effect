/**
 * Imperative Commands on a mounted Three.js tree: `measure`, `project` and
 * `lookAt` on the object an element renders to, and `invalidate`.
 *
 * Name the element with a ref from `Three.ref`, and run a Command from
 * `update`: its result comes back as a message. Results are plain data, so
 * they log and replay as they are. A ref whose element isn't rendered gives
 * `Option.none()` or `{ found: false }`.
 *
 * Commands run through `Three.Host`, `Viewport` and `Renderer.Refs`, all
 * framework services, so issuing them adds no requirements to a component.
 *
 * **Example** (Placing a label over a mesh)
 *
 * ```ts
 * import { Three, ThreeCommand } from "@effect/ui-three"
 * import { Option, Schema } from "effect"
 * import { UiSchema } from "effect/ui"
 *
 * const Cube = Three.ref("Cube", "mesh")
 *
 * const Message = UiSchema.TaggedEnum({
 *   ClickedCube: {},
 *   PlacedLabel: { x: Schema.Number, y: Schema.Number },
 *   HidLabel: {}
 * })
 *
 * export const Labelled = Three.component({
 *   name: "Labelled",
 *   model: Schema.NullOr(Schema.Struct({ x: Schema.Number, y: Schema.Number })),
 *   message: Message
 * }).make({
 *   init: () => null,
 *   update: {
 *     ClickedCube: ($) =>
 *       $.run(
 *         ThreeCommand.project(Cube, (projection) =>
 *           Option.match(projection, {
 *             onNone: () => Message.HidLabel(),
 *             onSome: ({ x, y }) => Message.PlacedLabel({ x, y })
 *           }))
 *       ),
 *     PlacedLabel: (_, { x, y }) => ({ x, y }),
 *     HidLabel: () => null
 *   },
 *   view: (h) => h.mesh.ref(Cube).on("click", Message.ClickedCube()).children(h.boxGeometry)
 * })
 * ```
 *
 * @stability experimental
 * @since 4.2.0
 */
import type * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as Command from "effect/ui/Command"
import * as Component from "effect/ui/Component"
import * as Renderer from "effect/ui/Renderer"
import * as THREE from "three"
import * as Three from "./Three.ts"
import * as Viewport from "./Viewport.ts"

/**
 * Result of a ref Command that acts: whether the ref's element was rendered,
 * and so the Command acted.
 *
 * @stability experimental
 * @category models
 * @since 4.2.0
 */
export interface Found {
  readonly found: boolean
}

/**
 * An object's bounds in world space.
 *
 * @stability experimental
 * @category models
 * @since 4.2.0
 */
export interface Bounds {
  readonly min: Three.Vec3
  readonly max: Three.Vec3
  readonly center: Three.Vec3
  readonly size: Three.Vec3
}

/**
 * Where an object's center is on screen.
 *
 * @stability experimental
 * @category models
 * @since 4.2.0
 */
export interface Projection {
  /** In normalized device coordinates. */
  readonly ndc: Three.Vec2
  /** In CSS pixels from the viewport's left edge. */
  readonly x: number
  /** In CSS pixels from the viewport's top edge. */
  readonly y: number
  /** Whether the center is in front of the camera and inside the view. */
  readonly visible: boolean
}

const Vec3Schema = Schema.Struct({
  x: Schema.Number,
  y: Schema.Number,
  z: Schema.Number
})

const vec3 = (v: THREE.Vector3): Three.Vec3 => ({ x: v.x, y: v.y, z: v.z })

const isObject3D = (node: unknown): node is THREE.Object3D =>
  node !== null && typeof node === "object" && (node as { readonly isObject3D?: unknown }).isObject3D === true

type HostShape = Context.Service.Shape<typeof Three.Host>

/**
 * Runs `f` on the object `ref` names, when it is rendered and is an object
 * in the scene graph rather than a material or geometry.
 */
const withObject = <A>(
  ref: Renderer.Ref<unknown>,
  f: (host: HostShape, object: THREE.Object3D) => A
): Effect.Effect<Option.Option<A>, never, Renderer.Refs | Three.Host> =>
  Renderer.Refs.use((refs) =>
    Effect.flatMap(refs.lookup(ref), (node) =>
      Option.isSome(node) && isObject3D(node.value)
        ? Three.Host.useSync((host) => Option.some(f(host, node.value as THREE.Object3D)))
        : Effect.succeed(Option.none()))
  )

const boundsOf = (scene: THREE.Scene, object: THREE.Object3D): Bounds => {
  // Props set since the last frame have not reached the world matrices yet.
  scene.updateMatrixWorld()
  const box = new THREE.Box3().setFromObject(object)
  if (box.isEmpty()) {
    const at = vec3(object.getWorldPosition(new THREE.Vector3()))
    return { min: at, max: at, center: at, size: { x: 0, y: 0, z: 0 } }
  }
  return {
    min: vec3(box.min),
    max: vec3(box.max),
    center: vec3(box.getCenter(new THREE.Vector3())),
    size: vec3(box.getSize(new THREE.Vector3()))
  }
}

/**
 * The Command definition behind {@link measure}.
 *
 * @stability experimental
 * @category commands
 * @since 4.2.0
 */
export const Measure: Command.Factory<
  { readonly ref: Renderer.Ref<any> },
  Option.Option<Bounds>
> = Command.make(
  "ThreeCommand.measure",
  { args: { ref: Renderer.Ref } },
  ({ ref }) => withObject(ref, (host, object) => boundsOf(host.scene, object))
)

/**
 * The Command definition behind {@link project}.
 *
 * @stability experimental
 * @category commands
 * @since 4.2.0
 */
export const Project: Command.Factory<
  { readonly ref: Renderer.Ref<any> },
  Option.Option<Projection>
> = Command.make(
  "ThreeCommand.project",
  { args: { ref: Renderer.Ref } },
  ({ ref }) =>
    Viewport.Viewport.use((viewport) =>
      withObject(ref, (host, object): Projection => {
        const { center } = boundsOf(host.scene, object)
        const camera = host.camera()
        // A camera outside the scene isn't updated with it.
        camera.updateMatrixWorld()
        const point = new THREE.Vector3(center.x, center.y, center.z)
        const depth = point.clone().applyMatrix4(camera.matrixWorldInverse).z
        const ndc = point.project(camera)
        const { height, width } = viewport.size()
        return {
          ndc: { x: ndc.x, y: ndc.y },
          x: (ndc.x + 1) / 2 * width,
          y: (1 - ndc.y) / 2 * height,
          visible: depth < 0 && Math.abs(ndc.x) <= 1 && Math.abs(ndc.y) <= 1
        }
      })
    )
)

/**
 * The Command definition behind {@link lookAt}.
 *
 * @stability experimental
 * @category commands
 * @since 4.2.0
 */
export const LookAt: Command.Factory<
  { readonly ref: Renderer.Ref<any>; readonly target: Three.Vec3 },
  Found
> = Command.make(
  "ThreeCommand.lookAt",
  { args: { ref: Renderer.Ref, target: Vec3Schema } },
  ({ ref, target }) =>
    Effect.map(
      withObject(ref, (host, object) => {
        object.lookAt(target.x, target.y, target.z)
        host.invalidate()
      }),
      (done): Found => ({ found: Option.isSome(done) })
    )
)

/**
 * The Command definition behind {@link invalidate}.
 *
 * @stability experimental
 * @category commands
 * @since 4.2.0
 */
export const Invalidate: Command.Factory<{}, Component.Noop> = Command.make(
  "ThreeCommand.invalidate",
  { args: {} },
  () =>
    Three.Host.useSync((host) => {
      host.invalidate()
      return Component.noop
    })
)

/**
 * Measures the world-space bounds of the object `ref` names, after commit.
 *
 * **Details**
 *
 * An object with nothing to bound, such as an empty group, gives its world
 * position as every corner and a size of zero.
 *
 * **Gotchas**
 *
 * Gives `Option.none()` when the element isn't rendered.
 *
 * @stability experimental
 * @category commands
 * @since 4.2.0
 */
export const measure = <N extends THREE.Object3D, Msg>(
  ref: Renderer.Ref<N>,
  f: (bounds: Option.Option<Bounds>) => Msg
): Command.Mapped<
  Command.Issued<Option.Option<Bounds>, never, Option.Option<Bounds>, "Effect">,
  Msg
> => Command.map(Measure.make({ ref }), f)

/**
 * Projects the center of the object `ref` names onto the screen, after
 * commit, through `Three.Host`'s camera and over the `Viewport`'s size.
 *
 * **When to use**
 *
 * Use to place an HTML label over an object.
 *
 * **Gotchas**
 *
 * Gives `Option.none()` when the element isn't rendered.
 *
 * @stability experimental
 * @category commands
 * @since 4.2.0
 */
export const project = <N extends THREE.Object3D, Msg>(
  ref: Renderer.Ref<N>,
  f: (projection: Option.Option<Projection>) => Msg
): Command.Mapped<
  Command.Issued<Option.Option<Projection>, never, Option.Option<Projection>, "Effect">,
  Msg
> => Command.map(Project.make({ ref }), f)

/**
 * Turns the object `ref` names to face `target`, a point in world space,
 * after commit, and asks for a frame.
 *
 * **Gotchas**
 *
 * The turn lasts until something sets the object's rotation again, such as
 * a `rotation` prop that changes.
 *
 * @stability experimental
 * @category commands
 * @since 4.2.0
 */
export const lookAt = <N extends THREE.Object3D, Msg>(
  ref: Renderer.Ref<N>,
  target: Three.Vec3,
  f: (result: Found) => Msg
): Command.Mapped<Command.Issued<Found, never, Found, "Effect">, Msg> => Command.map(LookAt.make({ ref, target }), f)

/**
 * Asks for the next frame to be drawn. Sends no message.
 *
 * **When to use**
 *
 * Use when something changed outside the view, such as a texture's pixels.
 *
 * @stability experimental
 * @category commands
 * @since 4.2.0
 */
export const invalidate = (): Command.Issued<
  Component.Noop,
  never,
  Component.Noop,
  "Effect"
> => Invalidate.make({})
