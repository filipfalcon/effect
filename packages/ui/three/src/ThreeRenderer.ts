/**
 * The renderer that draws a scene: the `ThreeRenderer` service, where
 * renderers come from, and the settings of one that may change while it
 * runs.
 *
 * Whatever owns the surface acquires the renderer, since its kind, WebGL or
 * WebGPU, can't change once a canvas has a context. Steps and mounts reach
 * it through `ThreeRenderer`, for post-processing or render targets.
 *
 * @stability experimental
 * @since 4.2.0
 */
import * as Context from "effect/Context"
import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import * as THREE from "three"
import type * as ThreeHost from "./ThreeHost.ts"

/**
 * Schema for which renderer draws. `"webgpu"` falls back to WebGL 2 where
 * the browser has no WebGPU.
 *
 * @stability experimental
 * @category schemas
 * @since 4.2.0
 */
export const RendererKind = Schema.Literals(["webgl", "webgpu"])

/**
 * Which renderer draws.
 *
 * @stability experimental
 * @category models
 * @since 4.2.0
 */
export type RendererKind = typeof RendererKind.Type

/**
 * The backend that actually draws.
 *
 * @stability experimental
 * @category models
 * @since 4.2.0
 */
export type Backend = "WebGL" | "WebGPU" | "WebGL 2 (WebGPU fallback)"

/**
 * What both Three.js renderers offer that the runtime uses.
 *
 * @stability experimental
 * @category models
 * @since 4.2.0
 */
export interface AnyRenderer {
  setPixelRatio(value: number): void
  setSize(width: number, height: number, updateStyle?: boolean): void
  render(scene: THREE.Object3D, camera: THREE.Camera): void
  dispose(): void
  toneMapping: THREE.ToneMapping
  toneMappingExposure: number
  shadowMap: { enabled: boolean }
}

/**
 * A running renderer and the backend it draws with.
 *
 * @stability experimental
 * @category services
 * @since 4.2.0
 */
export interface ThreeRendererShape {
  readonly renderer: AnyRenderer
  readonly backend: Backend
}

/**
 * Service for the renderer that draws the scene.
 *
 * @stability experimental
 * @category services
 * @since 4.2.0
 */
export class ThreeRenderer extends Context.Service<ThreeRenderer, ThreeRendererShape>()(
  "@effect/ui-three/ThreeRenderer"
) {}

/**
 * Error for a renderer of kind `renderer` that couldn't start, for
 * `reason`.
 *
 * @stability experimental
 * @category errors
 * @since 4.2.0
 */
export class RendererUnavailable extends Data.TaggedError("RendererUnavailable")<{
  readonly renderer: RendererKind
  readonly reason: string
}> {}

/**
 * Where canvases get their renderers.
 *
 * @stability experimental
 * @category services
 * @since 4.2.0
 */
export interface RendererFactoryShape {
  /** Starts a renderer of `kind` on `canvas` for the Scope, or fails with why it can't. */
  readonly acquire: (
    kind: RendererKind,
    canvas: HTMLCanvasElement
  ) => Effect.Effect<ThreeRendererShape, string, Scope.Scope>
  /** Called with the runtime once a canvas runs, for tests and tools. */
  readonly onStart?: ((runtime: ThreeHost.RuntimeShape) => void) | undefined
}

const reasonOf = (error: unknown): string => error instanceof Error ? error.message : String(error)

/**
 * The renderer factory that starts Three.js's WebGL and WebGPU renderers,
 * with antialiasing. Each renderer is disposed when its Scope closes.
 *
 * **Details**
 *
 * `three/webgpu` is imported only for a WebGPU renderer, so a page that
 * draws with WebGL never loads it.
 *
 * @stability experimental
 * @category constants
 * @since 4.2.0
 */
export const browserRenderers: RendererFactoryShape = {
  acquire: (kind, canvas) =>
    Effect.acquireRelease(
      kind === "webgl"
        ? Effect.try({
          try: (): ThreeRendererShape => ({
            renderer: new THREE.WebGLRenderer({ canvas, antialias: true }) as unknown as AnyRenderer,
            backend: "WebGL"
          }),
          catch: reasonOf
        })
        : Effect.tryPromise({
          try: async (): Promise<ThreeRendererShape> => {
            const { WebGPURenderer } = await import("three/webgpu")
            const renderer = new WebGPURenderer({ canvas, antialias: true })
            // WebGPU needs its device before the first `render`.
            await renderer.init()
            return {
              renderer: renderer as unknown as AnyRenderer,
              backend: (renderer.backend as { readonly isWebGPUBackend?: boolean }).isWebGPUBackend === true
                ? "WebGPU"
                : "WebGL 2 (WebGPU fallback)"
            }
          },
          catch: reasonOf
        }),
      ({ renderer }) => Effect.sync(() => renderer.dispose())
    )
}

/**
 * Reference to where canvases get their renderers: `browserRenderers` by
 * default, and a stub such as `TestThreeRenderer`'s in tests.
 *
 * @stability experimental
 * @category references
 * @since 4.2.0
 */
export const RendererFactory: Context.Reference<RendererFactoryShape> = Context.Reference<RendererFactoryShape>(
  "@effect/ui-three/ThreeRenderer/RendererFactory",
  { defaultValue: () => browserRenderers }
)

/**
 * Schema for the tone mapping a renderer applies.
 *
 * @stability experimental
 * @category schemas
 * @since 4.2.0
 */
export const ToneMapping = Schema.Literals([
  "none",
  "linear",
  "reinhard",
  "cineon",
  "aces",
  "agx",
  "neutral"
])

/**
 * The tone mapping a renderer applies.
 *
 * @stability experimental
 * @category models
 * @since 4.2.0
 */
export type ToneMapping = typeof ToneMapping.Type

/**
 * Schema for the renderer settings that may change while it runs: shadows,
 * tone mapping and exposure. An absent one takes the Three.js default.
 *
 * @stability experimental
 * @category schemas
 * @since 4.2.0
 */
export const Settings = Schema.Struct({
  shadows: Schema.optional(Schema.Boolean),
  toneMapping: Schema.optional(ToneMapping),
  exposure: Schema.optional(Schema.Number)
})

/**
 * Renderer settings that may change while it runs.
 *
 * @stability experimental
 * @category models
 * @since 4.2.0
 */
export type Settings = typeof Settings.Type

const toneMappings: Record<ToneMapping, THREE.ToneMapping> = {
  none: THREE.NoToneMapping,
  linear: THREE.LinearToneMapping,
  reinhard: THREE.ReinhardToneMapping,
  cineon: THREE.CineonToneMapping,
  aces: THREE.ACESFilmicToneMapping,
  agx: THREE.AgXToneMapping,
  neutral: THREE.NeutralToneMapping
}

/**
 * Applies `settings` to `renderer`, and sets an absent one back to the
 * Three.js default: no shadows, no tone mapping and an exposure of 1.
 *
 * @stability experimental
 * @category utils
 * @since 4.2.0
 */
export const applySettings = (renderer: AnyRenderer, settings: Settings): void => {
  renderer.shadowMap.enabled = settings.shadows ?? false
  renderer.toneMapping = toneMappings[settings.toneMapping ?? "none"]
  renderer.toneMappingExposure = settings.exposure ?? 1
}
