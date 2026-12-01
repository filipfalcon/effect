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
import * as Interaction from "./Interaction.ts"
import type * as Three from "./Three.ts"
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

interface Declared<P> {
  readonly handler: View.Handler<unknown, P>
}

const invoke = <P>(handler: View.Handler<unknown, P>, payload: P): unknown =>
  typeof handler === "function"
    ? (handler as (payload: P) => unknown)(payload)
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
  Subscription.direct<Declared<ResizePayload>, Msg, Viewport.Viewport>(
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

/**
 * Sends `handler`'s message for each click that no element got: a click on
 * empty space, or on objects without a click handler.
 *
 * **When to use**
 *
 * Use to clear a selection when the user clicks away from every object.
 *
 * **Gotchas**
 *
 * A kept child that isn't drawn, such as a hidden `h.keepAlive` tab, gets no
 * clicks, as its objects get none.
 *
 * **Example** (Clearing the selection)
 *
 * ```ts
 * import { ThreeSubscription } from "@effect/ui-three"
 * import { UiSchema } from "effect/ui"
 *
 * const Message = UiSchema.TaggedEnum({ Cleared: {} })
 *
 * const subscriptions = () => [ThreeSubscription.onPointerMissed(Message.Cleared())]
 * ```
 *
 * @stability experimental
 * @category subscriptions
 * @since 4.2.0
 */
export const onPointerMissed = <Msg>(
  handler: View.Handler<Msg, Three.PointerInfo>
): Subscription.Subscription<Msg, Interaction.Interaction> =>
  Subscription.direct<Declared<Three.PointerInfo>, Msg, Interaction.Interaction>(
    "@effect/ui-three/pointermissed",
    undefined,
    { handler },
    (context, { drawn, emit, enter, fail }) =>
      Context.get(context, Interaction.Interaction).onMissed((info) =>
        enter((latest) => {
          if (!drawn()) return
          try {
            const message = invoke(latest.handler, info)
            if (message !== undefined) emit(message as Msg)
          } catch (error) {
            fail(Cause.die(error))
          }
        })
      )
  )
