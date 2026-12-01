import { Three, ThreeCommand } from "@effect/ui-three"
import type { Option } from "effect"
import type { Command } from "effect/ui"
import { describe, expect, it } from "tstyche"

const Cube = Three.ref("Cube", "mesh")
const Paint = Three.ref("Paint", "meshStandardMaterial")

describe("ThreeCommand", () => {
  it("takes refs to objects in the scene graph only", () => {
    expect(ThreeCommand.measure).type.toBeCallableWith(Cube, () => "Msg")
    expect(ThreeCommand.project).type.toBeCallableWith(Cube, () => "Msg")
    expect(ThreeCommand.lookAt).type.toBeCallableWith(Cube, { x: 0, y: 0, z: 0 }, () => "Msg")
    expect(ThreeCommand.measure).type.not.toBeCallableWith(Paint, () => "Msg")
    expect(ThreeCommand.lookAt).type.not.toBeCallableWith(Paint, { x: 0, y: 0, z: 0 }, () => "Msg")
  })

  it("adds no requirements and maps plain-data results to a message", () => {
    expect(ThreeCommand.project(Cube, (projection: Option.Option<ThreeCommand.Projection>) => projection))
      .type.toBeAssignableTo<Command.Command<Option.Option<ThreeCommand.Projection>, never>>()
    expect(ThreeCommand.invalidate()).type.toBeAssignableTo<Command.Command<unknown, never>>()
  })
})
