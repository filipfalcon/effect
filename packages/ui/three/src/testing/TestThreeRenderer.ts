/**
 * A renderer that draws nothing, for tests that run a canvas's real mount in
 * a DOM without WebGL: `ThreeHost.mount`, or a page with a `ThreeCanvas`.
 *
 * **Example** (Clicking a cube in a page's canvas)
 *
 * ```ts
 * import { ThreePointer, TestThreeRenderer } from "@effect/ui-three/testing"
 * import { Effect } from "effect"
 * import type { Component } from "effect/ui"
 * import { BrowserHost } from "effect/ui/html"
 *
 * declare const Page: Component.Members<"Page", {}, null, never, never, never, never, any>
 *
 * export const clicked = Effect.gen(function*() {
 *   const renderer = TestThreeRenderer.make()
 *   yield* BrowserHost.mountEffect(Page, {}, document.body).pipe(
 *     Effect.provide(TestThreeRenderer.layer(renderer))
 *   )
 *   ThreePointer.make(renderer.runtime()).click("cube-1")
 * }).pipe(Effect.scoped)
 * ```
 *
 * @stability experimental
 * @since 4.2.0
 */
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as THREE from "three"
import type * as ThreeHost from "../ThreeHost.ts"
import * as ThreeRenderer from "../ThreeRenderer.ts"

/**
 * A stub renderer factory, with what the canvases it started did.
 *
 * @stability experimental
 * @category models
 * @since 4.2.0
 */
export interface TestThreeRenderer {
  /** The factory to provide as `ThreeRenderer.RendererFactory`. */
  readonly factory: ThreeRenderer.RendererFactoryShape
  /** How many frames were drawn, by every canvas it started. */
  readonly draws: () => number
  /** The runtime of the last canvas that started. Throws before one has. */
  readonly runtime: () => ThreeHost.RuntimeShape
}

/**
 * Options for `make`.
 *
 * @stability experimental
 * @category models
 * @since 4.2.0
 */
export interface MakeOptions {
  /** The backend its renderers report. `"WebGL"` by default. */
  readonly backend?: ThreeRenderer.Backend | undefined
  /** Fails every renderer with this reason, as a browser without WebGL would. */
  readonly unavailable?: string | undefined
  /** Throws this from every draw, as a lost device would. */
  readonly renderError?: unknown
}

/**
 * Creates a stub renderer factory whose renderers count their draws.
 *
 * @stability experimental
 * @category constructors
 * @since 4.2.0
 */
export const make = (options?: MakeOptions | undefined): TestThreeRenderer => {
  let draws = 0
  let started: ThreeHost.RuntimeShape | undefined
  const renderer: ThreeRenderer.AnyRenderer = {
    setPixelRatio: () => {},
    setSize: () => {},
    render: () => {
      if (options?.renderError !== undefined) throw options.renderError
      draws++
    },
    dispose: () => {},
    toneMapping: THREE.NoToneMapping,
    toneMappingExposure: 1,
    shadowMap: { enabled: false }
  }
  return {
    factory: {
      acquire: () =>
        options?.unavailable === undefined
          ? Effect.succeed({ renderer, backend: options?.backend ?? "WebGL" })
          : Effect.fail(options.unavailable),
      onStart: (runtime) => {
        started = runtime
      }
    },
    draws: () => draws,
    runtime: () => {
      if (started === undefined) {
        throw new Error("TestThreeRenderer: no canvas has started")
      }
      return started
    }
  }
}

/**
 * Provides `test`'s factory as `ThreeRenderer.RendererFactory`.
 *
 * @stability experimental
 * @category layers
 * @since 4.2.0
 */
export const layer = (test: TestThreeRenderer): Layer.Layer<never> =>
  Layer.succeed(ThreeRenderer.RendererFactory, test.factory) as Layer.Layer<never>
