/**
 * Pointer steps for tests, against a real raycast: find an object by name,
 * aim at the middle of its bounds, and send what a user's pointer would.
 *
 * A step fails, by throwing, when the pointer can't reach the object: when
 * no interactive object is there, or when another one covers it. A click
 * also fails when no element gets it.
 *
 * Messages a step causes are dispatched at once; their renders follow, as in
 * the app, so settle before reading what they changed.
 *
 * **Example** (Clicking a cube)
 *
 * ```ts
 * import { Three } from "@effect/ui-three"
 * import { ThreeTest } from "@effect/ui-three/testing"
 * import { Effect, Schema } from "effect"
 *
 * const Cube = Three.component({
 *   name: "Cube",
 *   model: Schema.Boolean,
 *   message: Schema.Boolean
 * }).make({
 *   init: () => false,
 *   update: (_, picked) => picked,
 *   view: (h) => h.mesh.props({ name: "cube" }).on("click", true).children(h.boxGeometry)
 * })
 *
 * export const picked = Effect.gen(function*() {
 *   const app = yield* ThreeTest.mount(Cube, {})
 *   app.pointer.click("cube")
 *   yield* app.settle
 *   return app.root.model() // true
 * }).pipe(Effect.scoped)
 * ```
 *
 * @stability experimental
 * @since 4.2.0
 */
import * as THREE from "three"
import type * as Interaction from "../Interaction.ts"
import type * as Three from "../Three.ts"
import type * as ThreeHost from "../ThreeHost.ts"

/**
 * Pointer steps over a running scene.
 *
 * @stability experimental
 * @category models
 * @since 4.2.0
 */
export interface ThreePointer {
  /** The object named `name`. */
  readonly find: (name: string) => THREE.Object3D
  /** Where the middle of `name`'s bounds is on screen, in normalized device coordinates. */
  readonly ndcOf: (name: string) => Three.Vec2
  /** Sends a pointer input as it is. Returns whether an element got it. */
  readonly send: (input: Interaction.PointerInput) => boolean
  /** Presses and releases over `name`, and clicks. */
  readonly click: (name: string, init?: Partial<Interaction.PointerInput> | undefined) => void
  /** Moves the pointer over `name`. */
  readonly hover: (name: string) => void
  /** Moves the pointer off the surface. */
  readonly leave: () => void
  /** Presses over `name`, moves to `to` and releases there. */
  readonly drag: (name: string, to: Three.Vec2) => void
}

const within = (object: THREE.Object3D, ancestor: THREE.Object3D): boolean => {
  for (let at: THREE.Object3D | null = object; at !== null; at = at.parent) {
    if (at === ancestor) return true
  }
  return false
}

/**
 * Creates pointer steps over `runtime`. `ThreeTest.mount` gives them as
 * `pointer`.
 *
 * @stability experimental
 * @category constructors
 * @since 4.2.0
 */
export const make = (
  runtime: Pick<ThreeHost.RuntimeShape, "scene" | "camera" | "interaction">
): ThreePointer => {
  const { camera, interaction, scene } = runtime

  const find = (name: string): THREE.Object3D => {
    const object = scene.getObjectByName(name)
    if (object === undefined) {
      throw new Error(`ThreePointer: no object named "${name}"`)
    }
    return object
  }

  const ndcOf = (name: string): Three.Vec2 => {
    const object = find(name)
    const view = camera()
    scene.updateMatrixWorld()
    view.updateMatrixWorld()
    const box = new THREE.Box3().setFromObject(object)
    const center = box.isEmpty()
      ? object.getWorldPosition(new THREE.Vector3())
      : box.getCenter(new THREE.Vector3())
    const projected = center.project(view)
    return { x: projected.x, y: projected.y }
  }

  /** Fails unless the nearest interactive hit at `ndc` is `name` or inside it. */
  const reach = (name: string, ndc: Three.Vec2): void => {
    const object = find(name)
    const picked = interaction.pick({ type: "pointermove", ndc })
    if (picked === undefined) {
      throw new Error(`ThreePointer: nothing interactive at "${name}"`)
    }
    if (!within(picked.object, object)) {
      const cover = picked.object.name === "" ? picked.object.type : picked.object.name
      throw new Error(`ThreePointer: "${name}" is covered by "${cover}"`)
    }
  }

  const send = (input: Interaction.PointerInput): boolean => interaction.input(input)

  return {
    find,
    ndcOf,
    send,
    click(name, init) {
      const ndc = ndcOf(name)
      reach(name, ndc)
      const base = { pointerType: "mouse" as const, ndc, ...init }
      send({ ...base, type: "pointerdown", buttons: 1 })
      send({ ...base, type: "pointerup" })
      if (!send({ ...base, type: "click" })) {
        throw new Error(`ThreePointer: nothing handles click on "${name}"`)
      }
    },
    hover(name) {
      const ndc = ndcOf(name)
      reach(name, ndc)
      send({ type: "pointermove", ndc, pointerType: "mouse" })
      interaction.flush()
    },
    leave() {
      send({ type: "pointerleave" })
    },
    drag(name, to) {
      const from = ndcOf(name)
      reach(name, from)
      send({ type: "pointerdown", ndc: from, buttons: 1 })
      send({ type: "pointermove", ndc: to, buttons: 1 })
      interaction.flush()
      send({ type: "pointerup", ndc: to })
    }
  }
}
