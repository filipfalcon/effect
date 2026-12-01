/**
 * Subscriptions that bring the Three.js runtime's inputs into a component's
 * Model as messages.
 *
 * @stability experimental
 * @since 4.2.0
 */
import * as Cause from "effect/Cause"
import * as Context from "effect/Context"
import * as Subscription from "effect/ui/Subscription"
import type * as View from "effect/ui/View"
import * as Viewport from "./Viewport.ts"

/**
 * The viewport's size and pixel ratio, as `onResize` sends it.
 *
 * @stability experimental
 * @category events
 * @since 4.2.0
 */
export interface ResizePayload {
  readonly width: number
  readonly height: number
  readonly dpr: number
}

interface Declared {
  readonly handler: View.Handler<unknown, ResizePayload>
}

const invoke = (
  handler: View.Handler<unknown, ResizePayload>,
  payload: ResizePayload
): unknown =>
  typeof handler === "function"
    ? (handler as (payload: ResizePayload) => unknown)(payload)
    : handler

/**
 * Sends `handler`'s message with the viewport's size once when the
 * Subscription starts, then after each change.
 *
 * **When to use**
 *
 * Use when a view lays out by the size of the surface it draws to.
 *
 * **Example** (Keeping the size in the Model)
 *
 * ```ts
 * import { ThreeSubscription } from "@effect/ui-three"
 * import { UiSchema } from "effect/ui"
 * import { Schema } from "effect"
 *
 * const Message = UiSchema.TaggedEnum({
 *   Resized: { width: Schema.Number, height: Schema.Number, dpr: Schema.Number }
 * })
 *
 * const subscriptions = () => [ThreeSubscription.onResize((size) => Message.Resized(size))]
 * ```
 *
 * @stability experimental
 * @category subscriptions
 * @since 4.2.0
 */
export const onResize = <Msg>(
  handler: View.Handler<Msg, ResizePayload>
): Subscription.Subscription<Msg, Viewport.Viewport> =>
  Subscription.direct<Declared, Msg, Viewport.Viewport>(
    "@effect/ui-three/resize",
    undefined,
    { handler },
    (context, { emit, enter, fail }) => {
      const viewport = Context.get(context, Viewport.Viewport)
      const send = (size: Viewport.Size, dpr: number) =>
        enter((latest) => {
          try {
            const message = invoke(latest.handler, {
              width: size.width,
              height: size.height,
              dpr
            })
            if (message !== undefined) emit(message as Msg)
          } catch (error) {
            fail(Cause.die(error))
          }
        })
      return {
        close: viewport.listen(send),
        start: () => send(viewport.size(), viewport.dpr())
      }
    }
  )
