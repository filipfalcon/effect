import { FrameLoop, Three, ThreeSubscription } from "@effect/ui-three"
import type { Interaction, Viewport } from "@effect/ui-three"
import { ThreeTest } from "@effect/ui-three/testing"
import type { Scope } from "effect"
import { Effect, Schema } from "effect"
import type { Subscription } from "effect/ui"
import type * as THREE from "three"
import { describe, expect, it } from "tstyche"

declare const h: Three.H<number>

const Spin = FrameLoop.step(
  "Spin",
  { args: { speed: Schema.Number } },
  (node: THREE.Object3D, args) =>
    Effect.succeed((frame: FrameLoop.Frame) => {
      node.rotation.y += args().speed * frame.delta
    })
)

const Zoom = FrameLoop.step(
  "Zoom",
  { args: {} },
  (camera: THREE.PerspectiveCamera) =>
    Effect.succeed(() => {
      camera.zoom = 2
    })
)

describe("FrameLoop.step", () => {
  it("takes its args and mounts on the nodes its setup takes", () => {
    expect(h.mesh.onMount).type.toBeCallableWith(Spin({ speed: 1 }))
    expect(h.perspectiveCamera.onMount).type.toBeCallableWith(Zoom())
    expect(h.mesh.onMount).type.not.toBeCallableWith(Zoom())
    expect(Spin).type.not.toBeCallableWith({ speed: "fast" })
  })
})

describe("ThreeSubscription.onResize", () => {
  it("requires the viewport", () => {
    expect(ThreeSubscription.onResize(({ width }) => width)).type.toBe<
      Subscription.Subscription<number, Viewport.Viewport>
    >()
  })
})

describe("ThreeSubscription.onPointerMissed", () => {
  it("requires pointer input", () => {
    expect(ThreeSubscription.onPointerMissed(({ ndc }) => ndc.x)).type.toBe<
      Subscription.Subscription<number, Interaction.Interaction>
    >()
  })
})

describe("ThreeTest.mount", () => {
  it("provides what steps, the viewport and pointer input require", () => {
    const Resized = Three.component({ name: "Resized", model: Schema.Number, message: Schema.Number }).make({
      init: () => 0,
      update: (_, width) => width,
      subscriptions: () => [
        ThreeSubscription.onResize(({ width }) => width),
        ThreeSubscription.onPointerMissed(({ ndc }) => ndc.x)
      ],
      view: (h) => h.mesh.onMount(Spin({ speed: 1 }))
    })
    expect(ThreeTest.mount(Resized, {})).type.toBe<
      Effect.Effect<ThreeTest.MountedApp<number, number, {}>, never, Scope.Scope>
    >()
  })
})
