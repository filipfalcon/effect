/**
 * A scene end to end on the runtime: the scene graph, frame steps, pointer
 * input through a real raycast, new props and teardown.
 */
import { ThreeTest } from "@effect/ui-three/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import * as THREE from "three"
import { vi } from "vitest"
import { Spinners } from "./fixtures/Spinners.ts"

const setup = Effect.fnUntraced(function*(props: { readonly count: number; readonly speed: number }) {
  const emitted: Array<unknown> = []
  const app = yield* ThreeTest.mount(Spinners, props, {
    onEmit: (event) => emitted.push(event)
  })
  const group = () => app.scene.children[0] as THREE.Group
  const cubes = () => group().children as Array<THREE.Mesh>
  return { ...app, emitted, cubes }
})

const material = (mesh: THREE.Mesh) => mesh.material as THREE.MeshStandardMaterial

const colorOf = (mesh: THREE.Mesh) => material(mesh).color.getHexString()

const hex = (name: string) => new THREE.Color(name).getHexString()

describe("a scene on the runtime", () => {
  it.effect("builds the scene graph from the view", () =>
    Effect.gen(function*() {
      const { cubes, scene } = yield* setup({ count: 3, speed: 1 })
      assert.strictEqual(scene.children.length, 1)
      assert.deepStrictEqual(cubes().map((cube) => cube.name), ["cube-0", "cube-1", "cube-2"])
      assert.deepStrictEqual(cubes().map((cube) => cube.position.x), [-1.6, 0, 1.6])
      const first = cubes()[0]!
      assert.instanceOf(first.geometry, THREE.BoxGeometry)
      assert.instanceOf(first.material, THREE.MeshStandardMaterial)
      assert.strictEqual(colorOf(first), hex("royalblue"))
    }).pipe(Effect.scoped))

  it.effect("runs a frame step per mounted Spin without any message", () =>
    Effect.gen(function*() {
      const { cubes, host, loop, root } = yield* setup({ count: 3, speed: 2 })
      const setProp = vi.spyOn(host, "setProp")
      const model = root.model()
      loop.advance(0.5)
      for (const cube of cubes()) {
        assert.closeTo(cube.rotation.y, 1, 1e-9)
        assert.closeTo(cube.rotation.x, 0.5, 1e-9)
      }
      assert.strictEqual(root.model(), model)
      assert.strictEqual(setProp.mock.calls.length, 0)
    }).pipe(Effect.scoped))

  it.effect("raycasts a click to the cube's handler and emits out of the tree", () =>
    Effect.gen(function*() {
      const { cubes, emitted, pointer, settle } = yield* setup({ count: 3, speed: 0 })
      pointer.click("cube-2")
      yield* settle
      assert.strictEqual(colorOf(cubes()[2]!), hex("hotpink"))
      assert.deepStrictEqual(emitted, [{ _tag: "Picked", id: 2 }])
      assert.isFalse(pointer.send({ type: "click", ndc: { x: 0.99, y: 0.99 } }))
    }).pipe(Effect.scoped))

  it.effect("sends enter and leave as the pointer moves between cubes", () =>
    Effect.gen(function*() {
      const { cubes, pointer, settle } = yield* setup({ count: 3, speed: 0 })
      pointer.hover("cube-0")
      yield* settle
      assert.strictEqual(colorOf(cubes()[0]!), hex("orange"))
      pointer.hover("cube-1")
      yield* settle
      assert.strictEqual(colorOf(cubes()[0]!), hex("royalblue"))
      assert.strictEqual(colorOf(cubes()[1]!), hex("orange"))
      pointer.leave()
      yield* settle
      assert.strictEqual(colorOf(cubes()[1]!), hex("royalblue"))
    }).pipe(Effect.scoped))

  it.effect("follows new props, removes cubes, stops their steps and disposes them", () =>
    Effect.gen(function*() {
      const { cubes, loop, root, settle } = yield* setup({ count: 3, speed: 1 })
      const removed = cubes()[2]!
      let disposed = false
      removed.geometry.addEventListener("dispose", () => {
        disposed = true
      })
      root.setProps({ count: 2, speed: 1 })
      yield* settle
      assert.deepStrictEqual(cubes().map((cube) => cube.name), ["cube-0", "cube-1"])
      assert.deepStrictEqual(cubes().map((cube) => cube.position.x), [-0.8, 0.8])
      assert.isNull(removed.parent)
      assert.isTrue(disposed)
      const angle = removed.rotation.y
      loop.advance(0.5)
      assert.strictEqual(removed.rotation.y, angle)
      assert.closeTo(cubes()[0]!.rotation.y, angle + 0.5, 1e-9)
    }).pipe(Effect.scoped))

  it.effect("keeps nodes across a re-render and skips unchanged array props", () =>
    Effect.gen(function*() {
      const { cubes, host, pointer, settle } = yield* setup({ count: 3, speed: 0 })
      const before = cubes()
      const createElement = vi.spyOn(host, "createElement")
      const setProp = vi.spyOn(host, "setProp")
      const positions = before.map((cube) => vi.spyOn(cube.position, "set"))
      const colors = before.map((cube) => vi.spyOn(material(cube).color, "set"))
      // Hovering re-renders the whole view; every position prop is a fresh array.
      pointer.hover("cube-1")
      yield* settle
      assert.deepStrictEqual(cubes(), before)
      assert.strictEqual(createElement.mock.calls.length, 0)
      assert.isAbove(setProp.mock.calls.length, 1)
      for (const position of positions) assert.strictEqual(position.mock.calls.length, 0)
      // Only the hovered cube's colour reaches Three.js.
      assert.deepStrictEqual(colors.map((color) => color.mock.calls.length), [0, 1, 0])
    }).pipe(Effect.scoped))

  it.effect("tears the scene down when the Scope closes", () =>
    Effect.gen(function*() {
      let disposed = false
      const scene = yield* setup({ count: 2, speed: 1 }).pipe(
        Effect.map(({ cubes, scene }) => {
          cubes()[0]!.geometry.addEventListener("dispose", () => {
            disposed = true
          })
          return scene
        }),
        Effect.scoped
      )
      assert.strictEqual(scene.children.length, 0)
      assert.isTrue(disposed)
    }))
})
