/**
 * The renderer's settings, and `ThreeHost.layerFromRenderer` drawing with a
 * renderer it was given, without a DOM.
 */
import { Three, ThreeHost, ThreeRenderer } from "@effect/ui-three"
import { assert, describe, it } from "@effect/vitest"
import { Context, Effect, Exit, Layer, Scope } from "effect"
import { HtmlSubscription } from "effect/ui/html"
import { TestAnimationFrames } from "effect/ui/html/testing"
import * as THREE from "three"

/** A renderer that records what it was asked, and throws `error` from every draw if given one. */
const stub = (error?: unknown) => {
  const sizes: Array<readonly [number, number, boolean | undefined]> = []
  const ratios: Array<number> = []
  const draws: Array<readonly [THREE.Object3D, THREE.Camera]> = []
  const renderer: ThreeRenderer.AnyRenderer = {
    setPixelRatio: (ratio) => ratios.push(ratio),
    setSize: (width, height, updateStyle) => sizes.push([width, height, updateStyle]),
    render: (scene, camera) => {
      draws.push([scene, camera])
      if (error !== undefined) throw error
    },
    dispose: () => {},
    toneMapping: THREE.NoToneMapping,
    toneMappingExposure: 1,
    shadowMap: { enabled: false }
  }
  return { renderer, sizes, ratios, draws }
}

/** Builds `layerFromRenderer` in `scope`, with frames to fire. */
const build = Effect.fnUntraced(function*(
  renderer: ThreeRenderer.AnyRenderer,
  scope: Scope.Scope,
  options?: Omit<ThreeHost.LayerFromRendererOptions, "vocabulary">
) {
  const frames = TestAnimationFrames.make()
  const context = yield* Layer.buildWithScope(
    ThreeHost.layerFromRenderer({ renderer, backend: "WebGL" }, { ...options, vocabulary: Three }),
    scope
  ).pipe(Effect.provideService(HtmlSubscription.AnimationFrames, frames))
  return { context, frames, runtime: Context.get(context, ThreeHost.Runtime) }
})

describe("ThreeRenderer.applySettings", () => {
  it("maps the settings onto the renderer, and sets absent ones back", () => {
    const { renderer } = stub()
    ThreeRenderer.applySettings(renderer, { toneMapping: "aces", exposure: 1.5, shadows: true })
    assert.strictEqual(renderer.toneMapping, THREE.ACESFilmicToneMapping)
    assert.strictEqual(renderer.toneMappingExposure, 1.5)
    assert.isTrue(renderer.shadowMap.enabled)
    ThreeRenderer.applySettings(renderer, {})
    assert.strictEqual(renderer.toneMapping, THREE.NoToneMapping)
    assert.strictEqual(renderer.toneMappingExposure, 1)
    assert.isFalse(renderer.shadowMap.enabled)
  })
})

describe("ThreeHost.layerFromRenderer", () => {
  it.effect("provides the renderer, and sizes it to the viewport once it has an area", () =>
    Effect.gen(function*() {
      const { ratios, renderer, sizes } = stub()
      const { context, runtime } = yield* build(renderer, yield* Effect.scope)
      assert.strictEqual(Context.get(context, ThreeRenderer.ThreeRenderer).renderer, renderer)
      assert.deepStrictEqual(sizes, [])
      runtime.viewport.set({ width: 400, height: 300 }, 2)
      assert.deepStrictEqual(sizes, [[400, 300, false]])
      assert.deepStrictEqual(ratios, [1, 2])
    }).pipe(Effect.scoped))

  it.effect("draws the scene through the camera on frames that draw", () =>
    Effect.gen(function*() {
      const { draws, renderer } = stub()
      const { frames, runtime } = yield* build(renderer, yield* Effect.scope)
      frames.fire()
      assert.deepStrictEqual(draws, [[runtime.scene, runtime.camera()]])
      frames.fire()
      assert.strictEqual(draws.length, 1)
      runtime.loop.invalidate()
      frames.fire()
      assert.strictEqual(draws.length, 2)
    }).pipe(Effect.scoped))

  it.effect("stops drawing when the renderer throws, and reports what it threw", () =>
    Effect.gen(function*() {
      const lost = new Error("device lost")
      const { draws, renderer } = stub(lost)
      const errors: Array<unknown> = []
      const { frames, runtime } = yield* build(renderer, yield* Effect.scope, {
        onRenderError: (error) => errors.push(error)
      })
      frames.fire()
      assert.deepStrictEqual(errors, [lost])
      runtime.loop.invalidate()
      frames.fire()
      assert.strictEqual(draws.length, 1)
    }).pipe(Effect.scoped))

  it.effect("stops drawing when the Layer closes", () =>
    Effect.gen(function*() {
      const { draws, renderer, sizes } = stub()
      const scope = yield* Scope.make()
      const { runtime } = yield* build(renderer, scope)
      yield* Scope.close(scope, Exit.void)
      runtime.loop.advance(0.016)
      runtime.viewport.set({ width: 400, height: 300 })
      assert.deepStrictEqual(draws, [])
      assert.deepStrictEqual(sizes, [])
    }))
})
