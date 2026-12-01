/**
 * The vocabulary of every class `three` exports that can be a tag: the
 * subclasses of `Object3D`, `Material`, `BufferGeometry` and `Texture`, and
 * the fogs. The module is the vocabulary, as `Three` is the core one:
 * `All.component` and `All.ref` belong to it, and the host takes it as
 * `ThreeHost.makeHost(All)` or `vocabulary: All`.
 *
 * **This imports all of Three.js.** The catalog is found by scanning the
 * module's exports, so a bundler can't drop the classes an app doesn't use.
 * It suits prototyping and tools. For an app, spread `Three.core` into
 * `Three.make` with the classes it needs.
 *
 * Tags are the class names with the first letter lowered:
 * `torusKnotGeometry`, `canvasTexture`, `lOD`.
 *
 * @stability experimental
 * @since 4.2.0
 */
import type * as Component from "effect/ui/Component"
import type * as Renderer from "effect/ui/Renderer"
import * as THREE from "three"
import * as Three from "./Three.ts"

type Exports = typeof THREE

type Base =
  | THREE.Object3D
  | THREE.Material
  | THREE.BufferGeometry
  | THREE.Texture
  | THREE.Fog
  | THREE.FogExp2

/**
 * The type of the catalog of every class `three` exports that can be a tag.
 *
 * @stability experimental
 * @category vocabulary
 * @since 4.2.0
 */
export type Catalog = {
  readonly [
    K in keyof Exports as Exports[K] extends new(...args: any) => Base ? Uncapitalize<K & string> : never
  ]: Exports[K]
}

const bases: ReadonlyArray<Function> = [
  THREE.Object3D,
  THREE.Material,
  THREE.BufferGeometry,
  THREE.Texture,
  THREE.Fog,
  THREE.FogExp2
]

const qualifies = (value: unknown): value is Three.Constructor =>
  typeof value === "function" &&
  bases.some((base) => value === base || value.prototype instanceof base)

/**
 * The catalog of every class `three` exports that can be a tag.
 *
 * @stability experimental
 * @category vocabulary
 * @since 4.2.0
 */
export const catalog: Catalog = Object.fromEntries(
  Object.entries(THREE)
    .filter(([, value]) => qualifies(value))
    .map(([name, value]) => [name[0]!.toLowerCase() + name.slice(1), value])
) as unknown as Catalog

/**
 * The vocabulary of every class `three` exports that can be a tag: the
 * `All` module as a value.
 *
 * **When to use**
 *
 * Use when prototyping, or in tools that render arbitrary Three.js classes.
 *
 * **Gotchas**
 *
 * It keeps all of Three.js in the bundle. An app should spread `Three.core`
 * into `Three.make` with the classes it needs.
 *
 * @stability experimental
 * @category vocabulary
 * @since 4.2.0
 */
export const vocabulary: Three.Vocabulary<Catalog> = Three.make(catalog)

/**
 * The name of every Three.js vocabulary.
 *
 * @stability experimental
 * @category vocabulary
 * @since 4.2.0
 */
export const name: typeof Three.name = Three.name

/**
 * The tags that may hold text: none, since a scene holds no text.
 *
 * @stability experimental
 * @category vocabulary
 * @since 4.2.0
 */
export const textParents: ReadonlyArray<string> = Three.textParents

/**
 * The element builders the vocabulary puts on `h`.
 *
 * @stability experimental
 * @category vocabulary
 * @since 4.2.0
 */
export const tags: Three.Vocabulary<Catalog>["tags"] = vocabulary.tags

/**
 * Phantom type carrier, so the `All` module namespace satisfies
 * `View.Vocabulary<Three.Elements<Catalog>>`.
 *
 * @stability experimental
 * @category vocabulary
 * @since 4.2.0
 */
export const Elements: Three.Elements<Catalog> | undefined = undefined

/**
 * Defines a component whose view renders this vocabulary, equivalent to
 * `Component.define({ ...options, elements: All })`.
 *
 * @stability experimental
 * @category constructors
 * @since 4.2.0
 */
export const component: Component.Define<Three.Elements<Catalog>> = vocabulary.component

/**
 * Declares a ref typed to the object a tag of this vocabulary constructs,
 * for Commands that need it.
 *
 * @stability experimental
 * @category refs
 * @since 4.2.0
 */
export const ref: <K extends keyof Catalog & string>(
  name: string,
  tag: K
) => Renderer.Ref<Three.NodeOf<Catalog, K>> = vocabulary.ref
