# `@effect/ui-three`

Three.js vocabulary and scene host for building 3D scenes with `effect/ui`. You write a scene graph as components.

## Requirements

- Peer dependencies: `effect`, `three` (`>=0.187.0`), and `@types/three` for TypeScript

## Modules

- `Three`: the core vocabulary, as `Html` is the HTML one: `Three.component`, `Three.H`, `Three.ref`, `Three.make(catalog)` with the default catalog `Three.core`, typed props, and `Three.Host`
- `ThreeHost`: `makeHost`, the `Renderer.Host` that renders a tree into a Three.js scene, and `layer`, the runtime around it
- `FrameLoop`: per-frame steps in stages, render modes, and `FrameLoop.step`
- `Viewport`: the size and pixel ratio of the surface a scene draws to
- `ThreeSubscription`: `onResize`
- `@effect/ui-three/testing`: `ThreeTest`, which mounts a scene with no renderer and no DOM, with frames to fire

## A scene

`Three.component` puts the core Three.js tags on `h`. Models, `update`, Commands, and queries work as they do in the browser.

```ts
export const Cubes = Three.component({
  name: "Cubes",
  props: Schema.Struct({ count: Schema.Number }),
  model: Schema.NullOr(Schema.Number),
  message: Schema.Number
}).make({
  init: () => null,
  update: (_, selected) => selected,
  view: (h, selected) =>
    h.group(
      h.ambientLight.props({ intensity: 0.4 }),
      h.directionalLight.props({ position: [5, 5, 5], intensity: 1.5 }),
      ...Array.from({ length: h.props.count }, (_, id) =>
        h.mesh
          .key(String(id))
          .props({ name: `cube-${id}`, position: [id * 1.6, 0, 0] })
          .children(
            h.boxGeometry.args(1, 1, 1),
            h.meshStandardMaterial.prop("color", selected === id ? "hotpink" : "royalblue")
          ))
    )
})
```

- `prop` and `props` accept what Three.js setters take: `[x, y, z]` or a `Vector3` for a vector, a number for `setScalar`, any colour representation for a `Color`. They are type-checked against the class each tag constructs, so a misspelled name doesn't compile. A dot path such as `prop("position.x", 2)` sets a nested field and takes any value.
- `args` takes the constructor parameters of the tag's class. The object is constructed with them. A prop never rebuilds an object: new `args` are copied into a geometry, and any other class needs a new `key`.
- A material or geometry child is assigned to its parent's `material` or `geometry`. `.attach(path)` assigns any child to a property path instead, such as `h.fog.attach("fog")` at the root. When several children hold one path, the last of them in order shows; what the path held comes back when the last of them leaves.
- A prop that goes away restores what its target held before. Identical values are skipped, so a fresh `[x, y, z]` on every render costs nothing.
- `makeDefault()` on a camera makes it the one the scene is viewed through. When several are marked, the one marked last is the camera, until it is unmarked with `makeDefault(false)` or disposed.
- Elements take no text and no events.
- The host disposes only what it constructed, never an object passed in as a prop value.

## The host

`ThreeHost.makeHost(vocabulary, options?)` is the `Renderer.Host` for a tree of that vocabulary. Provide it as `Renderer.Renderer`, provide `Three.Host` with the scene, the camera and a way to ask for a frame, and mount on a scene you own:

```ts
export const mounted = Effect.gen(function*() {
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera()
  const invalidate = () => {
    // Ask your render loop for a frame.
  }
  const host = ThreeHost.makeHost(Three, { invalidate })
  yield* Effect.addFinalizer(() => Effect.sync(host.dispose))
  const root = yield* Renderer.mount(Cubes, { count: 3 }, scene, { head: false }).pipe(
    Effect.provideContext(
      Context.make(Renderer.Renderer, { host }).pipe(
        Context.add(Three.Host, { scene, camera: () => camera, invalidate })
      )
    )
  )
  return { root, scene }
})
```

The host keeps a logical tree beside the scene graph, since materials and geometries are assigned to a property of their parent rather than parented. It calls `invalidate` once at the end of each flush that changed the scene, and `dispose` disposes what it still owns. It reports the camera marked with `makeDefault` to the `onCameraChange` option. What it can't do as asked, such as a path that doesn't resolve, goes to the `warn` option, `console.warn` by default.

`ThreeHost.layer` does all of this for you, and runs the scene over time.

## The runtime

`ThreeHost.layer({ vocabulary })` provides what runs a scene over time: the host, a frame loop fed by `HtmlSubscription.AnimationFrames`, the viewport, and the camera, along with `Renderer.Renderer` and `Three.Host`. It uses no renderer and no DOM: whatever draws the scene, such as a canvas, reads the parts from the `ThreeHost.Runtime` service, draws on the loop's `FrameLoop.Render` stage, and sets the viewport's size.

- The camera is the one marked with `makeDefault`, or else the `camera` option, by default a perspective camera 8 units in front of the origin. A perspective camera gets the viewport's aspect when it becomes the camera and whenever the viewport changes.
- The host asks the loop for a frame after each flush that changed the scene, and so does a change of the viewport.
- Closing the Layer disposes what the host still owns and stops the loop.

Views get the size as a message through `ThreeSubscription.onResize`, so they stay pure. Steps, mounts and Commands read it from the `Viewport` service.

## Animation

Continuous animation runs in frame steps, not through `update` and `view`. The Model keeps the intent, such as a speed, a target or a selection, and a step applies the motion to the node. A step sends no message and doesn't touch the renderer.

```ts
export const Spin = FrameLoop.step(
  "Spin",
  { args: { speed: Schema.Number } },
  (node: THREE.Object3D, args) =>
    Effect.succeed((frame: FrameLoop.Frame) => {
      node.rotation.y += args().speed * frame.delta
    })
)

// The Model is the speed in radians per second.
export const Turntable = Three.component({
  name: "Turntable",
  model: Schema.Number,
  message: Schema.Number
}).make({
  init: () => 3,
  update: (_, speed) => speed,
  view: (h, speed) => h.mesh.props({ name: "cube" }).onMount(Spin({ speed })).children(h.boxGeometry)
})
```

- The setup is an Effect, so it can use services. It runs once and returns the step. `args()` reads the latest args without a re-render.
- Steps run in stages, ordered by `before` and `after`, and by `order` within a stage. `FrameLoop.Update` runs first and `FrameLoop.Render` last. A stage's `run` callback decides how often its steps run in a frame, for a fixed-timestep physics stage.
- `"on-demand"`, the default render mode, draws when the scene changed or while a step that invalidates runs. A step that settles takes `invalidate: "never"` and calls `frame.invalidate()` while it still moves something. `"always"` draws every frame, and `"manual"` draws on each `advance`.
- The loop listens for frames only while it needs them, so an idle scene schedules none.
- A step that throws is removed, and the component that rendered its mount fails.

## Custom classes

`Three.make` makes a vocabulary from any catalog, shaped like the `Three` module, with its own `component` and `ref`. Spread `Three.core` and add classes from `three/addons` or your own, or list only the classes the app uses. There is no global registry, so two vocabularies don't interfere. Give the host the same vocabulary: every Three.js vocabulary shares one host marker, so the types can't catch a mismatch, and the host throws `Unknown Three.js tag` for a tag its catalog lacks.

```ts
class Spinner extends THREE.Group {
  speed = 1
}

const Scene = Three.make({ ...Three.core, spinner: Spinner })

const Spinning = Scene.component({ name: "Spinning", model: Schema.Null, message: Schema.Never }).make({
  init: () => null,
  update: (model) => model,
  view: (h) => h.spinner.props({ speed: 3 }).children(h.mesh(h.boxGeometry))
})

export const host = ThreeHost.makeHost(Scene)
```

A tag may not use a name `h` already has, such as `keepAlive` or `lazy`. A `text` tag replaces `h.text`.

`Three.core` has no `LOD`: an `LOD` shows one of the levels added with `addLevel`, and the host would add every child as shown at once. Add `THREE.LOD` to your own catalog and set its levels from a mount.

## Testing

`ThreeTest.mount` mounts a component on `ThreeHost.layer`, with no renderer and no DOM, and gives back the root, the scene, the camera, the host, the loop, the viewport, `settle`, and `frame`, which fires an animation frame:

```ts
export const cubes = Effect.gen(function*() {
  const app = yield* ThreeTest.mount(Cubes, { count: 3 })
  return app.scene.getObjectByName("cube-2")?.position.x // 3.2
}).pipe(Effect.scoped)

export const turned = Effect.gen(function*() {
  const app = yield* ThreeTest.mount(Turntable, {})
  yield* app.frame(500)
  return app.scene.getObjectByName("cube")?.rotation.y // 1.5
}).pipe(Effect.scoped)
```

The viewport is 800 by 800 unless the `size` option says otherwise, and frames come only from `frame`.

A component of a vocabulary made with `Three.make` is mounted with that vocabulary, which `ThreeTest` checks against the component: `ThreeTest.mount(Spinning, {}, { vocabulary: Scene })`.

## Credits

The prop setters, dot-path props, and attach rules are adapted from [Threlte](https://github.com/threlte/threlte), which is MIT-licensed. Its notice is in the header of `src/ThreeHost.ts`.
