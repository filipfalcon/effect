/**
 * The page around a canvas, with `HtmlScene`: the canvas mount's args and
 * what it reports, without a DOM or a renderer.
 */
import { describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing"
import { Locator } from "effect/ui/testing"
import { App, SpinnersCanvas } from "./fixtures/App.ts"

const canvas = (count: number, speed: number, renderer: "webgl" | "webgpu" = "webgl") =>
  SpinnersCanvas({
    props: { count, speed },
    renderer,
    settings: { toneMapping: "aces" }
  })

describe("ThreeCanvas in a page", () => {
  it.effect("drives the canvas with props and handles what the scene emits", () =>
    Effect.gen(function*() {
      const scene = yield* HtmlScene.make(App, {})
      scene
        .expectMount(canvas(3, 1))
        .expect(Locator.text("Starting renderer…")).toExist()
        .mounted(SpinnersCanvas, { _tag: "RendererReady", backend: "WebGL" })
        .expect(Locator.text("Drawing with WebGL")).toExist()
        .expect(Locator.text("Click a cube.")).toExist()
        .click(HtmlLocator.role("button", { name: "+ cube" }))
        .expectMount(canvas(4, 1))
        .click(HtmlLocator.role("button", { name: "faster" }))
        .expectMount(canvas(4, 1.5))
        .mounted(SpinnersCanvas, { _tag: "Emitted", event: { _tag: "Picked", id: 2 } })
        .expect(Locator.text("Picked cube 2.")).toExist()
    }))

  it.effect("shows why a renderer couldn't start", () =>
    Effect.gen(function*() {
      const scene = yield* HtmlScene.make(App, {})
      scene
        .expectMount(canvas(3, 1))
        .click(HtmlLocator.role("button", { name: "WebGPU" }))
        .expectMount(canvas(3, 1, "webgpu"))
        .mounted(SpinnersCanvas, { _tag: "RendererUnavailable", renderer: "webgpu", reason: "no adapter" })
        .expect(Locator.text("Drawing with nothing: no adapter")).toExist()
    }))

  it.effect("switches to a fresh WebGPU canvas and shows the backend it reports", () =>
    Effect.gen(function*() {
      const scene = yield* HtmlScene.make(App, {})
      scene
        .expectMount(canvas(3, 1))
        .mounted(SpinnersCanvas, { _tag: "RendererReady", backend: "WebGL" })
        .click(HtmlLocator.role("button", { name: "WebGPU" }))
        .expectMount(canvas(3, 1, "webgpu"))
        .expect(Locator.text("Starting renderer…")).toExist()
        .mounted(SpinnersCanvas, { _tag: "RendererReady", backend: "WebGPU" })
        .expect(Locator.text("Drawing with WebGPU")).toExist()
    }))
})
