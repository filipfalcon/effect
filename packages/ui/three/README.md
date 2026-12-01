# `@effect/ui-three`

Three.js vocabulary and scene host for building 3D scenes with `effect/ui`. You write a scene graph as components.

## Requirements

- Peer dependencies: `effect`, `three` (`>=0.187.0`), and `@types/three` for TypeScript
- Runtime: a browser with WebGL, or WebGPU for `renderer: "webgpu"`. Tests run in Node without either.

## Modules

- `Three`: the core vocabulary, as `Html` is the HTML one: `Three.component`, `Three.H`, `Three.ref`, `Three.make(catalog)` with the default catalog `Three.core`, typed props, and `Three.Host`
- `ThreeHost`: `makeHost`, the `Renderer.Host` that renders a tree into a Three.js scene; `layer`, the runtime around it; `layerFromRenderer` and `layerFromCanvas`, which draw it; and `mount` and `mountEffect`, for a Three.js app on a canvas
- `ThreeCanvas`: `make` and `view`, to embed a scene in an HTML view
- `ThreeRenderer`: the renderer as a service, `RendererFactory`, and the settings that may change while it runs
- `All`: the vocabulary of every class `three` exports that can be a tag. It imports all of Three.js.
- `FrameLoop`: per-frame steps in stages, render modes, and `FrameLoop.step`
- `Viewport`: the size and pixel ratio of the surface a scene draws to
- `Interaction`: pointer input without the DOM: raycasting, hover, capture and clicks
- `ThreeSubscription`: `onResize` and `onPointerMissed`
- `ThreeCommand`: `measure`, `project` and `lookAt` on the object a ref names, and `invalidate`
- `@effect/ui-three/testing`: `ThreeTest`, which mounts a scene with no renderer and no DOM, with frames to fire; `ThreePointer`, pointer steps against a real raycast; and `TestThreeRenderer`, a renderer that draws nothing, for a canvas's real mount in a DOM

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
          .on("click", id)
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
- Elements take no text. Objects in the scene graph take pointer events with `on`, such as `click` above: see [Pointer input](#pointer-input).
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

For pointer input, give the host to `Interaction.make`, which reads the handlers its elements declare. `ThreeHost.layer` does all of this for you, and runs the scene over time.

## The runtime

`ThreeHost.layer({ vocabulary })` provides what runs a scene over time: the host, a frame loop fed by `HtmlSubscription.AnimationFrames`, the viewport, the camera, and pointer input, along with `Renderer.Renderer` and `Three.Host`. It uses no renderer and no DOM: whatever draws the scene, such as a canvas, reads the parts from the `ThreeHost.Runtime` service, draws on the loop's `FrameLoop.Render` stage, sets the viewport's size, and feeds pointer input to `interaction`.

- The camera is the one marked with `makeDefault`, or else the `camera` option, by default a perspective camera 8 units in front of the origin. A perspective camera gets the viewport's aspect when it becomes the camera and whenever the viewport changes.
- The host asks the loop for a frame after each flush that changed the scene, and so does a change of the viewport.
- Closing the Layer disposes what the host still owns and stops the loop.

Views get the size as a message through `ThreeSubscription.onResize`, so they stay pure. Steps, mounts and Commands read it from the `Viewport` service.

On a canvas, `ThreeHost.layerFromCanvas` does the drawing, the sizing and the pointer input: see [On a canvas](#on-a-canvas).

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

## Pointer input

`Interaction` raycasts pointer input against the objects with pointer handlers. It uses no DOM: whatever owns the surface feeds it positions in normalized device coordinates, or rays for XR controllers. The innermost element with a handler gets an event, and only that one, as everywhere in `effect/ui`. The nearest hit decides: the event goes to the first element with a handler for it on the way up from the nearest hit, or to no one.

- Events: `click`, `dblclick`, `contextmenu`, `pointerdown`, `pointerup`, `pointercancel`, `pointermove`, `pointerenter`, `pointerleave`, and `wheel`, with `preventDefault` as in `Html`. Only objects in the scene graph take them, not materials or geometries.
- A click counts when the pointer went down and up on the same element and moved at most 8 pixels, or the `clickDistance` of the layer's `interaction` option. `ThreeSubscription.onPointerMissed` gets the clicks no element got.
- The element that takes a `pointerdown` gets that pointer's moves and its `pointerup` until release, or a `pointercancel` when the platform takes the pointer over.
- Payloads are plain data with `Html`'s field names, plus `ndc`, the `ray`, and a `hit` with the point, distance, normal, uv, face, and instance.
- Moves raycast at most once per frame, in the loop's `FrameLoop.Input` stage, and not at all while no element listens for moves or hover. Hover is checked again on each frame, since objects may move under a still pointer.
- A subtree `h.keepAlive` parks out of the scene can't be hit, and a kept child that isn't drawn gets no missed clicks.

## Commands

`ThreeCommand` reads and acts on the object an element renders to. Name the element with a ref from `Three.ref`, run the Command from `update`, and its result comes back as a message:

```ts
const Cube = Three.ref("Cube", "mesh")

const Message = UiSchema.TaggedEnum({
  ClickedCube: {},
  PlacedLabel: { x: Schema.Number, y: Schema.Number },
  HidLabel: {}
})

export const Labelled = Three.component({
  name: "Labelled",
  model: Schema.NullOr(Schema.Struct({ x: Schema.Number, y: Schema.Number })),
  message: Message
}).make({
  init: () => null,
  update: {
    ClickedCube: ($) =>
      $.run(
        ThreeCommand.project(Cube, (projection) =>
          Option.match(projection, {
            onNone: () => Message.HidLabel(),
            onSome: ({ x, y }) => Message.PlacedLabel({ x, y })
          }))
      ),
    PlacedLabel: (_, { x, y }) => ({ x, y }),
    HidLabel: () => null
  },
  view: (h) => h.mesh.ref(Cube).on("click", Message.ClickedCube()).children(h.boxGeometry)
})
```

- `measure` gives the object's bounds in world space, and `project` where its center is on screen, in CSS pixels and normalized device coordinates, through the scene's camera.
- `lookAt` turns the object to face a point, and `invalidate` asks for a frame after a change outside the view, such as a texture's pixels.
- Results are plain data. A ref whose element isn't rendered gives `Option.none()` or `{ found: false }`.
- The Commands need only framework services, so they add no requirements to a component.

## On a canvas

`ThreeHost.mount` runs a Three.js app on a `<canvas>` of its own, with no HTML around it. It acquires the renderer, keeps the viewport at the canvas's size, and feeds the scene the canvas's pointer events:

```ts
// In the browser entry module.
Effect.runFork(Layer.launch(ThreeHost.mount(Cubes, { count: 3 }, document.querySelector("canvas")!)))
```

- `renderer: "webgpu"` draws with WebGPU. `three/webgpu` is loaded only then, and where the browser has no WebGPU, Three.js falls back to WebGL 2. A renderer that can't start fails with `ThreeRenderer.RendererUnavailable`.
- `settings` sets shadows, tone mapping and exposure. A renderer that throws while drawing, such as on a lost device, stops drawing and goes to `onRenderError`.
- Frames come from the page's `HtmlSubscription.AnimationFrames` where it provides them, or else from the canvas's window.
- A root of a vocabulary made with `Three.make` takes that vocabulary as `vocabulary`, which is checked against the root's.
- `mountEffect` returns the root. Under them are `layerFromCanvas`, `layerFromRenderer` for a renderer you acquired, such as one on an `OffscreenCanvas`, and `layer`.

## Embedding in a page

`ThreeCanvas` embeds a scene component in an HTML view, as a root of its own on a `<canvas>`. `make` defines the canvas's mount from the scene, and `view` puts it on `h.canvas`:

```ts
const CubesCanvas = ThreeCanvas.make("CubesCanvas", Cubes)

const PageMessage = UiSchema.TaggedEnum({
  ClickedAdd: {},
  StartedRenderer: { backend: Schema.String },
  FailedRenderer: { reason: Schema.String }
})

export const Page = Html.component({
  name: "Page",
  model: Schema.Struct({ count: Schema.Number, status: Schema.String }),
  message: PageMessage
}).make({
  init: () => ({ count: 3, status: "Starting…" }),
  update: {
    ClickedAdd: ($) => $.evolve({ count: (count) => count + 1 }),
    StartedRenderer: ($, { backend }) => $.evolve({ status: `Drawing with ${backend}` }),
    FailedRenderer: ($, { reason }) => $.evolve({ status: `Can't draw: ${reason}` })
  },
  view: (h, model) =>
    h.main(
      h.button.on("click", PageMessage.ClickedAdd()).children("+ cube"),
      ThreeCanvas.view(h, CubesCanvas, {
        props: { count: model.count },
        settings: { toneMapping: "aces" },
        onReady: ({ backend }) => PageMessage.StartedRenderer({ backend }),
        onUnavailable: ({ reason }) => PageMessage.FailedRenderer({ reason })
      }).attr("aria-label", "Cubes"),
      h.output(model.status)
    )
})
```

- The scene's props, events and required services carry over to the page: the props are checked, `onEmit` takes the scene's events, and a service the scene needs that the page doesn't provide is a compile error on the page.
- New props reach the scene, and new settings the renderer, as the page renders them.
- A scene that fails, or a renderer that throws while drawing, fails the page component that rendered the canvas. A renderer that can't start comes as `onUnavailable`.
- A canvas that had a WebGL context can't get a WebGPU one, so key the canvas by the renderer when the page lets the user choose.
- The scene inherits the page's services, but has its own query cache and message log. Share state with the page through `UiAtom.share`.
- A scene written in a vocabulary from `Three.make` takes that vocabulary as `vocabulary` on `ThreeCanvas.make`, which is checked against the scene's.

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

`All` is the vocabulary of every class `three` exports that can be a tag, named by the class with its first letter lowered, such as `torusKnotGeometry` or `canvasTexture`. It is found by scanning `three`'s exports, so it keeps all of Three.js in the bundle: use it to prototype, or in tools, and give an app a catalog of its own.

## Testing

`ThreeTest.mount` mounts a component on `ThreeHost.layer`, with no renderer and no DOM, and gives back the root, the scene, the camera, the host, the loop, the viewport, `pointer`, `settle`, and `frame`, which fires an animation frame:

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

`pointer` drives the pointer through a real raycast. It finds an object by name, aims at the middle of its bounds, and fails when nothing interactive is there, when another object covers it, or, for a click, when no element gets it:

```ts
export const picked = Effect.gen(function*() {
  const app = yield* ThreeTest.mount(Cubes, { count: 3 })
  app.pointer.click("cube-2")
  yield* app.settle
  return app.root.model() // 2
}).pipe(Effect.scoped)
```

- `click(name)` presses, releases and clicks over `name`; `hover(name)` moves the pointer over it, `leave()` off the surface, and `drag(name, to)` presses over it, moves to `to` and releases there.
- `find(name)` and `ndcOf(name)` give the object and where it is on screen; `send(input)` sends any pointer input as it is and returns whether an element got it.

A component of a vocabulary made with `Three.make` is mounted with that vocabulary, which `ThreeTest` checks against the component: `ThreeTest.mount(Spinning, {}, { vocabulary: Scene })`.

A page with a `ThreeCanvas` is tested like any page: in `HtmlScene`, mounts don't run, so `expectMount` checks the args the page sends the canvas, and `mounted` feeds back its reports, such as `{ _tag: "Emitted", event }`. To run the canvas's real mount in a DOM, or `ThreeHost.mount`, provide `TestThreeRenderer.layer`: its renderers draw nothing and count their draws, and `runtime()` gives the scene of the last canvas that started, for `ThreePointer.make`:

```ts
export const clicked = Effect.gen(function*() {
  const renderer = TestThreeRenderer.make()
  yield* BrowserHost.mountEffect(Page, {}, document.body).pipe(Effect.provide(TestThreeRenderer.layer(renderer)))
  ThreePointer.make(renderer.runtime()).click("cube-1")
}).pipe(Effect.scoped)
```

`TestThreeRenderer.make` also takes `unavailable`, for a renderer that can't start, and `renderError`, for one that throws while drawing.

## Credits

The prop setters, dot-path props, and attach rules are adapted from [Threlte](https://github.com/threlte/threlte), which is MIT-licensed. Its notice is in the header of `src/ThreeHost.ts`.
