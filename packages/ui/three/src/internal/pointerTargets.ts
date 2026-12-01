/**
 * The pointer handlers the elements of a host made by `ThreeHost.makeHost`
 * declared. The host keeps them and registers them under itself, so
 * `Interaction.make` finds them from the host alone.
 *
 * @internal
 */
import type * as Renderer from "effect/ui/Renderer"
import type * as THREE from "three"
import * as Three from "../Three.ts"

/**
 * What `Interaction` reads of the handlers: which objects to raycast
 * against, who has a handler for an event, and a way to fire one.
 *
 * @internal
 */
export interface PointerTargets {
  /** The objects with a pointer handler. */
  readonly interactive: () => ReadonlyArray<THREE.Object3D>
  /** Whether any object has a handler for `type`. */
  readonly any: (type: Three.PointerEventName) => boolean
  /** Whether `object` has a handler for `type`. */
  readonly has: (object: THREE.Object3D, type: Three.PointerEventName) => boolean
  /**
   * Gives `payload` to `object`'s handler for `type`, and cancels the
   * platform's default through `prevent` as the handler's `preventDefault`
   * option says. Returns whether it had a handler.
   */
  readonly fire: (
    object: THREE.Object3D,
    type: Three.PointerEventName,
    payload: unknown,
    prevent?: (() => void) | undefined
  ) => boolean
}

/**
 * The host's side: keeps an object's events, or drops them.
 *
 * @internal
 */
export interface Registry extends PointerTargets {
  readonly set: (object: THREE.Object3D, events: Renderer.Events | undefined) => void
}

/**
 * The pointer targets of each host `ThreeHost.makeHost` made.
 *
 * @internal
 */
export const byHost = new WeakMap<Renderer.Host<any>, PointerTargets>()

/** The one test of whether `events` has a handler for `type`. */
const hasHandler = (events: Renderer.Events | undefined, type: string): boolean =>
  events !== undefined && events.handlers[type] !== undefined

/**
 * Creates an empty registry.
 *
 * @internal
 */
export const make = (): Registry => {
  /** The objects with a pointer handler, and their events. */
  const entries = new Map<THREE.Object3D, Renderer.Events>()
  /** How many objects have a handler, per event. */
  const counts = new Map<Three.PointerEventName, number>()
  let list: ReadonlyArray<THREE.Object3D> | undefined

  const count = (events: Renderer.Events | undefined, by: number): void => {
    for (const type of Three.pointerEvents) {
      if (hasHandler(events, type)) counts.set(type, (counts.get(type) ?? 0) + by)
    }
  }

  return {
    set(object, events) {
      const had = entries.get(object)
      count(had, -1)
      const interacts = Three.pointerEvents.some((type) => hasHandler(events, type))
      if (interacts) {
        entries.set(object, events!)
        count(events, 1)
      } else {
        entries.delete(object)
      }
      if (interacts !== (had !== undefined)) list = undefined
    },
    interactive: () => list ??= Array.from(entries.keys()),
    any: (type) => (counts.get(type) ?? 0) > 0,
    has: (object, type) => hasHandler(entries.get(object), type),
    fire(object, type, payload, prevent) {
      const events = entries.get(object)
      if (events === undefined || !hasHandler(events, type)) return false
      if (events.options[type]?.preventDefault === "always") prevent?.()
      events.dispatch(
        type,
        events.handlers[type],
        payload,
        prevent === undefined ? undefined : (options) => {
          if (options.preventDefault === true) prevent()
        }
      )
      return true
    }
  }
}
