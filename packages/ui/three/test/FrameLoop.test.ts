import { FrameLoop } from "@effect/ui-three"
import { assert, describe, it } from "@effect/vitest"
import { TestAnimationFrames } from "effect/ui/html/testing"
import { vi } from "vitest"

const record = (log: Array<string>, name: string): FrameLoop.Step => () => {
  log.push(name)
}

/** Test frames that tell whether anything listens to them. */
const watchedFrames = () => {
  const frames = TestAnimationFrames.make()
  let listeners = 0
  return {
    now: frames.now,
    fire: frames.fire,
    listen: (listener: (time: number) => void) => {
      listeners++
      const unlisten = frames.listen(listener)
      return () => {
        listeners--
        unlisten()
      }
    },
    listening: () => listeners > 0
  }
}

describe("FrameLoop", () => {
  describe("stages and order", () => {
    it("runs stages by their constraints and steps by order within one", () => {
      const loop = FrameLoop.make({ mode: "always" })
      const physics = FrameLoop.stage("physics", {
        after: [FrameLoop.Update],
        before: [FrameLoop.Render]
      })
      const log: Array<string> = []
      loop.add(record(log, "render"), { stage: FrameLoop.Render })
      loop.add(record(log, "physics"), { stage: physics })
      loop.add(record(log, "update-late"), { order: 1 })
      loop.add(record(log, "update-early"), { order: -1 })
      loop.add(record(log, "update"))
      loop.add(record(log, "input"), { stage: FrameLoop.Input })
      loop.advance(0.016)
      assert.deepStrictEqual(log, [
        "input",
        "update-early",
        "update",
        "update-late",
        "physics",
        "render"
      ])
    })

    it("runs a stage's steps as its run callback says, for a fixed timestep", () => {
      const loop = FrameLoop.make({ mode: "always" })
      const fixed = 1 / 60
      let accumulated = 0
      const physics = FrameLoop.stage("physics", {
        after: [FrameLoop.Update],
        run: (frame, runSteps) => {
          accumulated += frame.delta
          while (accumulated >= fixed) {
            accumulated -= fixed
            runSteps(fixed)
          }
        }
      })
      const deltas: Array<number> = []
      loop.add((frame) => {
        deltas.push(frame.delta)
      }, { stage: physics })
      loop.advance(0.05)
      assert.strictEqual(deltas.length, 3)
      for (const delta of deltas) assert.closeTo(delta, fixed, 1e-12)
      loop.advance(0.005)
      assert.strictEqual(deltas.length, 3)
    })

    it("logs a stage's run callback that throws and keeps running the other stages", () => {
      const loop = FrameLoop.make({ mode: "always" })
      const boom = new Error("boom")
      const broken = FrameLoop.stage("broken", {
        after: [FrameLoop.Update],
        run: () => {
          throw boom
        }
      })
      const log: Array<string> = []
      loop.add(record(log, "broken"), { stage: broken })
      loop.add(record(log, "render"), { stage: FrameLoop.Render })
      const error = vi.spyOn(console, "error").mockImplementation(() => {})
      try {
        loop.advance(0.016)
        loop.advance(0.016)
        assert.deepStrictEqual(error.mock.calls, [
          ["Three.js: frame stage \"broken\" threw", boom],
          ["Three.js: frame stage \"broken\" threw", boom]
        ])
      } finally {
        error.mockRestore()
      }
      assert.deepStrictEqual(log, ["render", "render"])
    })

    it("refuses stages whose constraints form a cycle", () => {
      const loop = FrameLoop.make()
      const a: FrameLoop.Stage = FrameLoop.stage("a", {
        after: [FrameLoop.Render],
        before: [FrameLoop.Update]
      })
      loop.add(() => {}, { stage: a })
      assert.throws(() => loop.advance(0.016), /^FrameLoop: stage constraints form a cycle$/)
    })
  })

  describe("registration", () => {
    it("runs a step added during a frame from the next frame on", () => {
      const loop = FrameLoop.make({ mode: "always" })
      const log: Array<string> = []
      loop.add(() => {
        log.push("first")
        if (log.length === 1) loop.add(record(log, "added"))
      })
      loop.advance(0.016)
      assert.deepStrictEqual(log, ["first"])
      loop.advance(0.016)
      assert.deepStrictEqual(log, ["first", "first", "added"])
    })

    it("stops a step removed during a frame, itself included", () => {
      const loop = FrameLoop.make({ mode: "always" })
      const log: Array<string> = []
      const removeSelf = loop.add(() => {
        log.push("self")
        removeSelf()
      })
      let removeLater = () => {}
      loop.add(() => {
        log.push("remover")
        removeLater()
      })
      removeLater = loop.add(record(log, "later"), { order: 1 })
      loop.advance(0.016)
      loop.advance(0.016)
      assert.deepStrictEqual(log, ["self", "remover", "remover"])
    })

    it("sorts thousands of added steps once, at the next frame", () => {
      const loop = FrameLoop.make({ mode: "always" })
      let runs = 0
      const removals = Array.from(
        { length: 5000 },
        (_, i) => loop.add(() => runs++, { order: i % 7 })
      )
      loop.advance(0.016)
      assert.strictEqual(runs, 5000)
      for (const remove of removals) remove()
      loop.advance(0.016)
      assert.strictEqual(runs, 5000)
    })
  })

  describe("render modes", () => {
    it("draws on demand only when invalidated or while a step invalidates", () => {
      const loop = FrameLoop.make()
      assert.isTrue(loop.advance(0.016), "the first frame draws")
      assert.isFalse(loop.advance(0.016), "nothing asked for this one")
      loop.invalidate()
      assert.isTrue(loop.advance(0.016))
      assert.isFalse(loop.advance(0.016))
      const remove = loop.add(() => {})
      assert.isTrue(loop.advance(0.016))
      assert.isTrue(loop.advance(0.016))
      remove()
      assert.isFalse(loop.advance(0.016))
    })

    it("lets a step that settles draw only while it calls invalidate", () => {
      const loop = FrameLoop.make()
      loop.advance(0.016)
      let moving = true
      loop.add((frame) => {
        if (moving) frame.invalidate()
      }, { invalidate: "never" })
      assert.isTrue(loop.advance(0.016))
      moving = false
      assert.isFalse(loop.advance(0.016))
    })

    it("draws every frame in always mode and every advance in manual mode", () => {
      const always = FrameLoop.make({ mode: "always" })
      always.advance(0.016)
      assert.isTrue(always.advance(0.016))
      const manual = FrameLoop.make({ mode: "manual" })
      manual.advance(0.016)
      assert.isTrue(manual.advance(0.016))
    })
  })

  describe("errors", () => {
    it("removes a step that throws, reports it and keeps the others running", () => {
      const loop = FrameLoop.make({ mode: "always" })
      const errors: Array<unknown> = []
      let runs = 0
      loop.add(() => {
        throw new Error("boom")
      }, { onError: (error) => errors.push(error) })
      loop.add(() => runs++)
      loop.advance(0.016)
      loop.advance(0.016)
      assert.strictEqual(errors.length, 1)
      assert.strictEqual(runs, 2)
    })

    it("logs a step that throws without its own onError", () => {
      const loop = FrameLoop.make({ mode: "always" })
      const boom = new Error("boom")
      let runs = 0
      loop.add(() => {
        runs++
        throw boom
      })
      const error = vi.spyOn(console, "error").mockImplementation(() => {})
      try {
        loop.advance(0.016)
        loop.advance(0.016)
        assert.deepStrictEqual(error.mock.calls, [["Three.js: a frame step threw and was removed", boom]])
      } finally {
        error.mockRestore()
      }
      assert.strictEqual(runs, 1)
    })
  })

  describe("frame source", () => {
    it("listens for frames only while it needs them", () => {
      const frames = watchedFrames()
      const loop = FrameLoop.make({ frames })
      let ran = 0
      let drawn = 0
      loop.add(() => ran++, { invalidate: "never" })
      loop.add(() => drawn++, { stage: FrameLoop.Render, invalidate: "never" })
      assert.isTrue(frames.listening(), "the first frame is wanted")
      frames.fire(16)
      assert.isFalse(frames.listening(), "an idle scene stops")
      frames.fire(16)
      assert.strictEqual(ran, 1)
      loop.invalidate()
      assert.isTrue(frames.listening())
      frames.fire(16)
      assert.strictEqual(drawn, 2)
      assert.isFalse(frames.listening())
      const remove = loop.add(() => {})
      frames.fire(16)
      frames.fire(16)
      assert.isTrue(frames.listening())
      remove()
      frames.fire(16)
      assert.isFalse(frames.listening())
      assert.strictEqual(ran, 5)
      loop.close()
    })

    it("runs the steps of a requested frame without drawing it", () => {
      const frames = watchedFrames()
      const loop = FrameLoop.make({ frames })
      let ran = 0
      let drawn = 0
      loop.add(() => ran++, { stage: FrameLoop.Input, invalidate: "never" })
      loop.add(() => drawn++, { stage: FrameLoop.Render, invalidate: "never" })
      frames.fire(16)
      assert.isFalse(frames.listening())
      loop.request()
      assert.isTrue(frames.listening())
      frames.fire(16)
      assert.deepStrictEqual([ran, drawn], [2, 1])
      assert.isFalse(frames.listening())
      loop.close()
    })

    it("measures delta in seconds from when it resumed, not across the idle time", () => {
      const frames = TestAnimationFrames.make()
      const loop = FrameLoop.make({ frames })
      frames.fire(16)
      // Idle: time passes with nobody listening.
      frames.fire(5000)
      const deltas: Array<number> = []
      loop.add((frame) => {
        deltas.push(frame.delta)
      })
      frames.fire(20)
      assert.strictEqual(deltas.length, 1)
      assert.closeTo(deltas[0]!, 0.02, 1e-12)
      loop.close()
    })

    it("never listens in manual mode, and stops listening when closed", () => {
      const manualFrames = watchedFrames()
      const manual = FrameLoop.make({ frames: manualFrames, mode: "manual" })
      let runs = 0
      manual.add(() => runs++)
      manual.invalidate()
      assert.isFalse(manualFrames.listening())
      manualFrames.fire(16)
      assert.strictEqual(runs, 0)
      assert.isTrue(manual.advance(0.016))
      assert.strictEqual(runs, 1)
      const alwaysFrames = watchedFrames()
      const always = FrameLoop.make({ frames: alwaysFrames, mode: "always" })
      alwaysFrames.fire(16)
      assert.isTrue(alwaysFrames.listening())
      always.close()
      assert.isFalse(alwaysFrames.listening())
    })
  })
})
