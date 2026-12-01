// @vitest-environment happy-dom
/**
 * Real canvases, in a DOM, with renderers that draw nothing: a scene
 * embedded in a page with `ThreeCanvas`, and a Three.js app mounted on a
 * canvas with `ThreeHost.mountEffect`.
 */
import { Three, ThreeCanvas, ThreeHost, ThreeRenderer } from "@effect/ui-three"
import { TestThreeRenderer, ThreePointer } from "@effect/ui-three/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import { BrowserHost, Html, HtmlSubscription } from "effect/ui/html"
import { TestAnimationFrames } from "effect/ui/html/testing"
import * as THREE from "three"
import { App } from "./fixtures/App.ts"
import { Spinners } from "./fixtures/Spinners.ts"

const settle = Effect.promise(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))

const element = <K extends keyof HTMLElementTagNameMap>(tag: K) => {
  const node = document.createElement(tag)
  document.body.append(node)
  return node
}

/** Gives `node` a layout size, which the DOM here doesn't compute. */
const resize = (node: HTMLElement, width: number, height: number) => {
  Object.defineProperty(node, "clientWidth", { configurable: true, value: width })
  Object.defineProperty(node, "clientHeight", { configurable: true, value: height })
}

/**
 * The init of a mouse's pointer event at `x`, `y` on its target. This DOM
 * takes `offsetX` and `offsetY` from the init, which the DOM types don't
 * list.
 */
const at = (
  x: number,
  y: number,
  init?: PointerEventInit
): PointerEventInit & { readonly offsetX: number; readonly offsetY: number } => ({
  pointerId: 1,
  pointerType: "mouse",
  bubbles: true,
  ...init,
  offsetX: x,
  offsetY: y
})

const button = (root: Element, text: string) =>
  [...root.querySelectorAll("button")].find((b) => b.textContent === text) as HTMLButtonElement

const meshes = (scene: THREE.Scene) => scene.children[0]!.children.filter((child) => child instanceof THREE.Mesh)

/** A renderer factory whose renderers draw nothing, keeping each renderer and runtime it started. */
const recording = () => {
  const renderers: Array<ThreeRenderer.AnyRenderer & { draws: number }> = []
  const runtimes: Array<ThreeHost.RuntimeShape> = []
  const factory: ThreeRenderer.RendererFactoryShape = {
    acquire: () =>
      Effect.sync(() => {
        const renderer = {
          draws: 0,
          setPixelRatio: () => {},
          setSize: () => {},
          render() {
            renderer.draws++
          },
          dispose: () => {},
          toneMapping: THREE.NoToneMapping,
          toneMappingExposure: 1,
          shadowMap: { enabled: false }
        }
        renderers.push(renderer)
        return { renderer, backend: "WebGL" }
      }),
    onStart: (runtime) => runtimes.push(runtime)
  }
  return { renderers, runtimes, layer: Layer.succeed(ThreeRenderer.RendererFactory, factory) }
}

describe("ThreeCanvas", () => {
  it.effect("carries props into the scene and the scene's events back to the page", () =>
    Effect.gen(function*() {
      const renderer = TestThreeRenderer.make()
      const page = element("div")
      yield* BrowserHost.mountEffect(App, {}, page).pipe(
        Effect.provide(TestThreeRenderer.layer(renderer))
      )
      yield* settle
      assert.include(page.textContent, "Drawing with WebGL")
      const cubes = () => meshes(renderer.runtime().scene)
      assert.strictEqual(cubes().length, 3)

      button(page, "+ cube").click()
      yield* settle
      assert.strictEqual(cubes().length, 4)

      ThreePointer.make(renderer.runtime()).click("cube-1")
      yield* settle
      assert.include(page.textContent, "Picked cube 1.")
      assert.isAbove(renderer.draws(), 0)
    }).pipe(Effect.scoped))

  it.effect("tells the page when the renderer can't start", () =>
    Effect.gen(function*() {
      const renderer = TestThreeRenderer.make({ unavailable: "no WebGL" })
      const page = element("div")
      yield* BrowserHost.mountEffect(App, {}, page).pipe(
        Effect.provide(TestThreeRenderer.layer(renderer))
      )
      yield* settle
      assert.include(page.textContent, "Drawing with nothing: no WebGL")
    }).pipe(Effect.scoped))

  it.effect("fails the page component when the scene fails", () =>
    Effect.gen(function*() {
      const renderer = TestThreeRenderer.make()
      const Fragile = Three.component({
        name: "Fragile",
        props: Schema.Struct({ crash: Schema.Boolean }),
        model: Schema.Null,
        message: Schema.Never
      }).make({
        init: () => null,
        update: (model) => model,
        view: (h) => {
          if (h.props.crash) throw new Error("the scene broke")
          return h.group()
        }
      })
      const FragileCanvas = ThreeCanvas.make("FragileCanvas", Fragile)
      const Page = Html.component({
        name: "Page",
        model: Schema.Boolean,
        message: Schema.Boolean
      }).make({
        init: () => false,
        update: (_, crash) => crash,
        view: (h, crash) => ThreeCanvas.view(h, FragileCanvas, { props: { crash } })
      })
      const root = yield* BrowserHost.mountEffect(Page, {}, element("div")).pipe(
        Effect.provide(TestThreeRenderer.layer(renderer))
      )
      yield* settle
      assert.strictEqual(root.model(), false)
      // The scene started.
      renderer.runtime()
      root.send(true)
      yield* settle
      assert.isUndefined(root.model())
    }).pipe(Effect.scoped))

  it.effect("fails the page component when the renderer throws", () =>
    Effect.gen(function*() {
      const renderer = TestThreeRenderer.make({ renderError: new Error("device lost") })
      const root = yield* BrowserHost.mountEffect(App, {}, element("div")).pipe(
        Effect.provide(TestThreeRenderer.layer(renderer))
      )
      yield* settle
      assert.isUndefined(root.model())
    }).pipe(Effect.scoped))

  it.effect("applies new settings to the renderer and draws again", () =>
    Effect.gen(function*() {
      const { layer, renderers } = recording()
      const SpinnersCanvas = ThreeCanvas.make("SpinnersCanvas", Spinners)
      const Page = Html.component({
        name: "Page",
        model: Schema.Number,
        message: Schema.Number
      }).make({
        init: () => 1,
        update: (_, exposure) => exposure,
        view: (h, exposure) =>
          ThreeCanvas.view(h, SpinnersCanvas, {
            props: { count: 1, speed: 0 },
            settings: { toneMapping: "aces", exposure }
          })
      })
      const root = yield* BrowserHost.mountEffect(Page, {}, element("div")).pipe(Effect.provide(layer))
      yield* settle
      const [renderer] = renderers
      assert.strictEqual(renderer!.toneMapping, THREE.ACESFilmicToneMapping)
      assert.strictEqual(renderer!.toneMappingExposure, 1)
      root.send(2)
      yield* settle
      assert.strictEqual(renderer!.toneMapping, THREE.ACESFilmicToneMapping)
      assert.strictEqual(renderer!.toneMappingExposure, 2)
      assert.strictEqual(renderers.length, 1)
    }).pipe(Effect.scoped))

  it.effect("runs each canvas as a root with a path of its own", () =>
    Effect.gen(function*() {
      const { layer, runtimes } = recording()
      // Names its group with an id derived from its root's path.
      const Named = Three.component({
        name: "Named",
        props: Schema.Struct({ count: Schema.Number }),
        model: Schema.Null,
        message: Schema.Never
      }).make({
        init: () => null,
        update: (model) => model,
        view: (h) =>
          h.group.props({ name: h.id("scene") }).children(
            ...Array.from({ length: h.props.count }, (_, id) => h.mesh.key(String(id)))
          )
      })
      const NamedCanvas = ThreeCanvas.make("NamedCanvas", Named)
      const Page = Html.component({
        name: "Page",
        model: Schema.Null,
        message: Schema.Never
      }).make({
        init: () => null,
        update: (model) => model,
        view: (h) =>
          h.main(
            ThreeCanvas.view(h, NamedCanvas, { props: { count: 1 } }),
            ThreeCanvas.view(h, NamedCanvas, { props: { count: 2 } })
          )
      })
      const root = yield* BrowserHost.mountEffect(Page, {}, element("div")).pipe(Effect.provide(layer))
      yield* settle
      assert.strictEqual(root.model(), null)
      assert.deepStrictEqual(runtimes.map(({ scene }) => meshes(scene).length).sort(), [1, 2])
      const [first, second] = runtimes.map(({ scene }) => scene.children[0]!.name)
      assert.notStrictEqual(first, second)
    }).pipe(Effect.scoped))

  it.effect("runs a scene of a made vocabulary, with the camera it is given", () =>
    Effect.gen(function*() {
      class Spinner extends THREE.Group {
        speed = 1
      }
      const Scene = Three.make({ ...Three.core, spinner: Spinner })
      const Spinning = Scene.component({
        name: "Spinning",
        model: Schema.Null,
        message: Schema.Never
      }).make({
        init: () => null,
        update: (model) => model,
        view: (h) => h.spinner.props({ speed: 3 })
      })
      const SpinningCanvas = ThreeCanvas.make("SpinningCanvas", Spinning, {
        vocabulary: Scene,
        camera: () => new THREE.OrthographicCamera()
      })
      const Page = Html.component({
        name: "Page",
        model: Schema.Null,
        message: Schema.Never
      }).make({
        init: () => null,
        update: (model) => model,
        view: (h) => ThreeCanvas.view(h, SpinningCanvas, { props: {} })
      })
      const renderer = TestThreeRenderer.make()
      yield* BrowserHost.mountEffect(Page, {}, element("div")).pipe(
        Effect.provide(TestThreeRenderer.layer(renderer))
      )
      yield* settle
      const { camera, scene } = renderer.runtime()
      assert.instanceOf(scene.children[0], Spinner)
      assert.strictEqual((scene.children[0] as Spinner).speed, 3)
      assert.instanceOf(camera(), THREE.OrthographicCamera)
    }).pipe(Effect.scoped))
})

describe("ThreeHost.mountEffect", () => {
  it.effect("mounts a Three.js app on a canvas and draws it", () =>
    Effect.gen(function*() {
      const renderer = TestThreeRenderer.make()
      const emitted: Array<unknown> = []
      const root = yield* ThreeHost.mountEffect(
        Spinners,
        { count: 2, speed: 1 },
        element("canvas"),
        { onEmit: (event) => emitted.push(event) }
      ).pipe(Effect.provide(TestThreeRenderer.layer(renderer)))
      yield* settle
      const { scene } = renderer.runtime()
      assert.strictEqual(meshes(scene).length, 2)
      assert.isAbove(renderer.draws(), 0)

      root.setProps({ count: 3, speed: 1 })
      yield* settle
      assert.strictEqual(meshes(scene).length, 3)

      ThreePointer.make(renderer.runtime()).click("cube-2")
      assert.deepStrictEqual(emitted, [{ _tag: "Picked", id: 2 }])
    }).pipe(Effect.scoped))

  it.effect("fails with RendererUnavailable when the renderer can't start", () =>
    Effect.gen(function*() {
      const renderer = TestThreeRenderer.make({ unavailable: "no adapter" })
      const error = yield* ThreeHost.mountEffect(
        Spinners,
        { count: 1, speed: 1 },
        element("canvas"),
        { renderer: "webgpu" }
      ).pipe(Effect.provide(TestThreeRenderer.layer(renderer)), Effect.flip)
      assert.strictEqual(error._tag, "RendererUnavailable")
      assert.strictEqual(error.renderer, "webgpu")
      assert.strictEqual(error.reason, "no adapter")
    }).pipe(Effect.scoped))

  it.effect("feeds the canvas's pointer events to the scene", () =>
    Effect.gen(function*() {
      const renderer = TestThreeRenderer.make()
      const canvas = element("canvas")
      resize(canvas, 800, 800)
      const emitted: Array<unknown> = []
      yield* ThreeHost.mountEffect(
        Spinners,
        { count: 1, speed: 0 },
        canvas,
        { onEmit: (event) => emitted.push(event) }
      ).pipe(Effect.provide(TestThreeRenderer.layer(renderer)))
      yield* settle
      // The middle of the canvas, where the one cube is.
      canvas.dispatchEvent(new PointerEvent("pointerdown", at(400, 400, { buttons: 1 })))
      canvas.dispatchEvent(new PointerEvent("pointerup", at(400, 400)))
      canvas.dispatchEvent(new MouseEvent("click", at(400, 400)))
      assert.deepStrictEqual(emitted, [{ _tag: "Picked", id: 0 }])
      // Off to the side, over nothing.
      canvas.dispatchEvent(new MouseEvent("click", at(20, 400)))
      assert.strictEqual(emitted.length, 1)
    }).pipe(Effect.scoped))

  it.effect("keeps the viewport at the canvas's size", () =>
    Effect.gen(function*() {
      const view = document.defaultView as unknown as { ResizeObserver: unknown }
      const original = view.ResizeObserver
      const observed: Array<() => void> = []
      view.ResizeObserver = class {
        constructor(callback: () => void) {
          observed.push(callback)
        }
        observe() {}
        disconnect() {}
      }
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          view.ResizeObserver = original
        })
      )
      const renderer = TestThreeRenderer.make()
      const canvas = element("canvas")
      resize(canvas, 300, 150)
      yield* ThreeHost.mountEffect(Spinners, { count: 1, speed: 0 }, canvas).pipe(
        Effect.provide(TestThreeRenderer.layer(renderer))
      )
      const { viewport } = renderer.runtime()
      assert.deepStrictEqual(viewport.size(), { width: 300, height: 150 })
      resize(canvas, 600, 400)
      for (const callback of observed) callback()
      assert.deepStrictEqual(viewport.size(), { width: 600, height: 400 })
    }).pipe(Effect.scoped))

  it.effect("takes its frames from the AnimationFrames in context", () =>
    Effect.gen(function*() {
      const renderer = TestThreeRenderer.make()
      const frames = TestAnimationFrames.make()
      yield* ThreeHost.mountEffect(Spinners, { count: 1, speed: 0 }, element("canvas")).pipe(
        Effect.provide(TestThreeRenderer.layer(renderer)),
        Effect.provideService(HtmlSubscription.AnimationFrames, frames)
      )
      yield* settle
      assert.strictEqual(renderer.draws(), 0)
      frames.fire()
      assert.strictEqual(renderer.draws(), 1)
    }).pipe(Effect.scoped))
})
