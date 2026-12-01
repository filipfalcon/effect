import { FrameLoop, Three, ThreeCanvas } from "@effect/ui-three"
import { Context, Effect, Schema } from "effect"
import { Html } from "effect/ui/html"
import type * as Mount from "effect/ui/Mount"
import * as THREE from "three"
import { describe, expect, it } from "tstyche"
import { Spinners } from "../test/fixtures/Spinners.ts"

type RequirementsOf<F> = F extends Mount.Factory<any, any, any, infer R> ? R : never

class Telemetry extends Context.Service<Telemetry, { readonly n: number }>()("Telemetry") {}

const Tick = FrameLoop.step(
  "Tick",
  { args: {} },
  () => Effect.map(Effect.service(Telemetry), () => () => {})
)

const Measured = Three.component({
  name: "Measured",
  model: Schema.Null,
  message: Schema.Never
}).make({
  init: () => null,
  update: (model) => model,
  view: (h) => h.group.onMount(Tick())
})

class Spinner extends THREE.Group {
  speed = 1
}

const Scene = Three.make({ ...Three.core, spinner: Spinner })

const Spinning = Scene.component({ name: "Spinning", model: Schema.Null, message: Schema.Never }).make({
  init: () => null,
  update: (model) => model,
  view: (h) => h.spinner
})

const HtmlApp = Html.component({
  name: "HtmlApp",
  model: Schema.Null,
  message: Schema.Never
}).make({
  init: () => null,
  update: (model) => model,
  view: (h) => h.div
})

const SpinnersCanvas = ThreeCanvas.make("SpinnersCanvas", Spinners)
const MeasuredCanvas = ThreeCanvas.make("MeasuredCanvas", Measured)

declare const page: Html.Tags<"Msg">

describe("ThreeCanvas.make", () => {
  it("takes the scene's props as the mount's props", () => {
    expect(SpinnersCanvas).type.toBeCallableWith({
      props: { count: 3, speed: 1 },
      renderer: "webgl",
      settings: {}
    })
    expect(SpinnersCanvas).type.not.toBeCallableWith({
      props: { count: "3", speed: 1 },
      renderer: "webgl",
      settings: {}
    })
  })

  it("needs the services the scene needs, except the ones the canvas provides", () => {
    expect<RequirementsOf<typeof MeasuredCanvas>>().type.toBe<Telemetry>()
    // Spinners' steps need the frame loop, which the canvas provides.
    expect<RequirementsOf<typeof SpinnersCanvas>>().type.toBe<never>()
  })

  it("requires a made vocabulary, and only that one", () => {
    expect(ThreeCanvas.make).type.toBeCallableWith("SpinningCanvas", Spinning, { vocabulary: Scene })
    expect(ThreeCanvas.make).type.not.toBeCallableWith("SpinningCanvas", Spinning)
    expect(ThreeCanvas.make).type.not.toBeCallableWith("SpinningCanvas", Spinning, { vocabulary: Three })
    expect(ThreeCanvas.make).type.toBeCallableWith("SpinnersCanvas", Spinners, { vocabulary: Three })
    expect(ThreeCanvas.make).type.toBeCallableWith("SpinnersCanvas", Spinners, {
      camera: () => new THREE.OrthographicCamera(),
      mode: "always"
    })
  })

  it("rejects a scene of another host's vocabulary", () => {
    expect(ThreeCanvas.make).type.not.toBeCallableWith("HtmlCanvas", HtmlApp)
  })
})

describe("ThreeCanvas.view", () => {
  it("types the handlers by the scene's events", () => {
    expect(ThreeCanvas.view).type.toBeCallableWith(page, SpinnersCanvas, {
      props: { count: 3, speed: 1 },
      onEmit: (event: { readonly _tag: "Picked"; readonly id: number }) => event.id > 0 ? "Msg" : undefined
    })
    expect(ThreeCanvas.view).type.not.toBeCallableWith(page, SpinnersCanvas, {
      props: { count: 3, speed: 1 },
      onEmit: (event: { readonly _tag: "Moved" }) => event._tag === "Moved" ? "Msg" : undefined
    })
    expect(ThreeCanvas.view).type.not.toBeCallableWith(page, SpinnersCanvas, {
      props: { count: "3", speed: 1 }
    })
  })

  it("carries the scene's requirements to the canvas element", () => {
    expect(ThreeCanvas.view(page, MeasuredCanvas, { props: {} })).type.toBe<
      Html.Element<"Msg", Telemetry, Html.EventsOf<"canvas">, HTMLCanvasElement, "canvas">
    >()
  })
})
