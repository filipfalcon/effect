/**
 * The size and pixel ratio of the surface a scene draws to.
 *
 * Steps, mounts and Commands read it synchronously through the `Viewport`
 * service. A view never reads it: it gets the size as a message through
 * `ThreeSubscription.onResize`, so the view stays pure and the size is logged
 * and replayed like any other input.
 *
 * Whatever owns the surface sets it, such as a canvas from a
 * `ResizeObserver`, or a test.
 *
 * @stability experimental
 * @since 4.2.0
 */
import * as Context from "effect/Context"

/**
 * A surface size in CSS pixels.
 *
 * @stability experimental
 * @category models
 * @since 4.2.0
 */
export interface Size {
  readonly width: number
  readonly height: number
}

/**
 * The surface's current size and pixel ratio, with a way to hear of changes.
 *
 * @stability experimental
 * @category services
 * @since 4.2.0
 */
export interface ViewportShape {
  readonly size: () => Size
  readonly dpr: () => number
  /** Calls `listener` after each change, and returns its removal. */
  readonly listen: (listener: (size: Size, dpr: number) => void) => () => void
  /** Sets the size and pixel ratio. Listeners hear of it only if either changed. */
  readonly set: (size: Size, dpr?: number) => void
}

/**
 * Service that holds the size and pixel ratio of the surface a scene draws to.
 *
 * @stability experimental
 * @category services
 * @since 4.2.0
 */
export class Viewport extends Context.Service<Viewport, ViewportShape>()(
  "@effect/ui-three/Viewport"
) {}

declare module "effect/ui/Command" {
  interface FrameworkServices {
    readonly ThreeViewport: Viewport
  }
}

/**
 * Creates a viewport that starts at `initial` and `initialDpr`.
 *
 * @stability experimental
 * @category constructors
 * @since 4.2.0
 */
export const make = (
  initial: Size = { width: 0, height: 0 },
  initialDpr = 1
): ViewportShape => {
  let size = initial
  let dpr = initialDpr
  const listeners = new Set<{ readonly f: (size: Size, dpr: number) => void }>()
  return {
    size: () => size,
    dpr: () => dpr,
    listen(f) {
      const entry = { f }
      listeners.add(entry)
      return () => {
        listeners.delete(entry)
      }
    },
    set(next, nextDpr = dpr) {
      if (
        next.width === size.width && next.height === size.height &&
        nextDpr === dpr
      ) return
      size = { width: next.width, height: next.height }
      dpr = nextDpr
      for (const entry of Array.from(listeners)) {
        if (listeners.has(entry)) entry.f(size, dpr)
      }
    }
  }
}
