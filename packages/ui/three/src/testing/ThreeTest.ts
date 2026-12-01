/**
 * A test harness that mounts a Three.js component on `ThreeHost.layer`, with
 * no renderer and no DOM, animation frames of its own to fire, and pointer
 * steps against a real raycast.
 *
 * **Example** (Checking what a frame step did)
 *
 * ```ts
 * import { FrameLoop, Three } from "@effect/ui-three"
 * import { ThreeTest } from "@effect/ui-three/testing"
 * import { Effect, Schema } from "effect"
 * import type * as THREE from "three"
 *
 * const Spin = FrameLoop.step(
 *   "Spin",
 *   { args: {} },
 *   (node: THREE.Object3D) =>
 *     Effect.succeed((frame: FrameLoop.Frame) => {
 *       node.rotation.y += frame.delta
 *     })
 * )
 *
 * const Cube = Three.component({
 *   name: "Cube",
 *   model: Schema.Null,
 *   message: Schema.Never
 * }).make({
 *   init: () => null,
 *   update: (model) => model,
 *   view: (h) => h.mesh.props({ name: "cube" }).onMount(Spin())
 * })
 *
 * export const angle = Effect.gen(function*() {
 *   const app = yield* ThreeTest.mount(Cube, {})
 *   yield* app.frame(500)
 *   return app.scene.getObjectByName("cube")?.rotation.y // 0.5
 * }).pipe(Effect.scoped)
 * ```
 *
 * @stability experimental
 * @since 4.2.0
 */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import type * as Scope from "effect/Scope"
import type * as Component from "effect/ui/Component"
import * as HtmlSubscription from "effect/ui/html/HtmlSubscription"
import * as TestAnimationFrames from "effect/ui/html/testing/TestAnimationFrames"
import * as Renderer from "effect/ui/Renderer"
import type * as View from "effect/ui/View"
import type * as THREE from "three"
import type * as FrameLoop from "../FrameLoop.ts"
import type * as Interaction from "../Interaction.ts"
import * as Three from "../Three.ts"
import * as ThreeHost from "../ThreeHost.ts"
import type * as Viewport from "../Viewport.ts"
import * as ThreePointer from "./ThreePointer.ts"

type IsCore<V> = [V] extends [never] ? true
  : [V] extends [Three.Elements<Three.Core>] ? [Three.Elements<Three.Core>] extends [V] ? true
    : false
  : false

/**
 * The `vocabulary` option for a root of vocabulary `V`: optional for the core
 * vocabulary and a host-neutral root, which mount with `Three`, and
 * otherwise required and checked against `V`.
 */
type VocabularyOption<V extends View.Elements> = IsCore<V> extends true ? {
    /** The vocabulary the scene is written in. `Three` by default. */
    readonly vocabulary?: Pick<Three.Vocabulary<Three.Core>, "name" | "catalog"> | undefined
  }
  : {
    /** The vocabulary the scene is written in: what `Three.make` returned. */
    readonly vocabulary: Pick<
      Three.Vocabulary<V extends { readonly Catalog: infer C extends Three.Catalog } ? C : never>,
      "name" | "catalog"
    >
  }

/**
 * Options for {@link mount}.
 *
 * @stability experimental
 * @category models
 * @since 4.2.0
 */
export type TestOptions<V extends View.Elements, Events = unknown> =
  & VocabularyOption<V>
  & Pick<ThreeHost.LayerOptions, "scene" | "camera" | "mode" | "warn" | "interaction">
  & {
    /** The viewport's size in CSS pixels. 800 by 800 by default. */
    readonly size?: Viewport.Size | undefined
    readonly key?: string | undefined
    readonly onEmit?: ((event: Events) => void) | undefined
  }

/** The options argument of `mount`: optional unless the root's vocabulary must be given. */
type OptionsArgument<V extends View.Elements, Events> = IsCore<V> extends true
  ? [options?: TestOptions<V, Events> | undefined]
  : [options: TestOptions<V, Events>]

/**
 * A component mounted by {@link mount}, with the scene it renders to, the
 * host, the runtime around them, and the ways to drive it.
 *
 * @stability experimental
 * @category models
 * @since 4.2.0
 */
export interface MountedApp<out Model, in Msg, in Props = never> {
  readonly root: Renderer.Root<Model, Msg, Props>
  readonly scene: THREE.Scene
  /** The camera the scene is viewed through, as `Three.Host` gives it. */
  readonly camera: () => THREE.Camera
  readonly host: Renderer.Host<object>
  readonly loop: FrameLoop.FrameLoopShape
  readonly viewport: Viewport.ViewportShape
  /** Pointer steps against a real raycast. */
  readonly pointer: ThreePointer.ThreePointer
  /** Lets renders and mounts started by the last input run. */
  readonly settle: Effect.Effect<void>
  /** Fires an animation frame `ms` after the last, 16 by default, and settles. */
  readonly frame: (ms?: number) => Effect.Effect<void>
}

const drainMicrotasks: Effect.Effect<void> = Effect.promise(async () => {
  for (let i = 0; i < 4; i++) {
    await new Promise<void>((resolve) => queueMicrotask(resolve))
  }
})

const settle: Effect.Effect<void> = Effect.andThen(
  Effect.promise(() => new Promise<void>((resolve) => setTimeout(resolve, 0))),
  drainMicrotasks
)

/**
 * Mounts `component` with `props` on `ThreeHost.layer`, with the viewport at
 * `size`, and settles. It lives until the caller's Scope closes, and the host
 * then disposes what it still owns.
 *
 * **Details**
 *
 * Frames come only from `frame`, so the loop runs no steps on its own.
 * Pointer input comes from `pointer`.
 *
 * **Gotchas**
 *
 * A component of a vocabulary made with `Three.make` needs that vocabulary
 * as the `vocabulary` option, for the host to construct its classes.
 *
 * @stability experimental
 * @category constructors
 * @since 4.2.0
 */
export const mount = <
  Name extends string,
  Props,
  Model,
  Msg,
  Events,
  R,
  V extends View.Elements,
  RP = never
>(
  component:
    & Component.Members<Name, Props, Model, Msg, Events, R, V, any>
    & ThreeHost.ThreeRoot<V>,
  props: Component.PropsInput<Props, never, RP>,
  ...[options]: OptionsArgument<V, Events>
): Effect.Effect<
  MountedApp<Model, Msg, Props>,
  never,
  | Exclude<
    R | RP,
    Three.Host | FrameLoop.FrameLoop | Viewport.Viewport | Interaction.Interaction | ThreeHost.Runtime
  >
  | Scope.Scope
> =>
  Effect.gen(function*() {
    const frames = TestAnimationFrames.make()
    // Built before the root mounts, so it closes after the root unmounts.
    const context = yield* Layer.build(
      ThreeHost.layer({
        vocabulary: options?.vocabulary ?? Three,
        scene: options?.scene,
        camera: options?.camera,
        mode: options?.mode,
        warn: options?.warn,
        interaction: options?.interaction
      })
    ).pipe(Effect.provideService(HtmlSubscription.AnimationFrames, frames))
    const runtime = Context.get(context, ThreeHost.Runtime)
    const { camera, loop, scene, viewport } = runtime
    viewport.set(options?.size ?? { width: 800, height: 800 })
    const root = yield* Effect.provideContext(
      Renderer.mount(component as any, props as any, scene, {
        key: options?.key,
        onEmit: options?.onEmit,
        head: false
      }),
      context
    )
    yield* settle
    return {
      root,
      scene,
      camera,
      host: Context.get(context, Renderer.Renderer).host,
      loop,
      viewport,
      pointer: ThreePointer.make(runtime),
      settle,
      frame: (ms = 16) => Effect.andThen(Effect.sync(() => frames.fire(ms)), settle)
    }
  }) as any
