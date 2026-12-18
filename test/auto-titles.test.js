import { expect, test } from "bun:test"
import { setImmediate as flush } from "node:timers/promises"
import { setup } from "../plugins/auto-titles/index.js"
import { cleanTitle, likelyShift, parseModel } from "../plugins/auto-titles/context.js"

async function fixture(options = {}) {
  const location = { directory: "/project" }
  const thread = {
    id: "one", location, title: "Old title", outcome: "succeeded",
    time: { created: 1, updated: 2, busy: 1, idle: 2 }, model: { providerID: "mock", id: "first" },
  }
  const stored = new Map()
  const calls = []
  const messages = []
  let hook, controls, stream, cleanup
  const app = {
    location,
    storage: {
      get: key => stored.get(key),
      set: (key, value) => stored.set(key, value),
      remove: key => stored.delete(key),
    },
    rpc: { register: (_, handlers) => {
      controls = handlers
      return { dispose() {} }
    } },
    session: {
      hook(name, fn) { expect(name).toBe("title"); hook = fn },
      get: () => structuredClone(thread),
      context: () => messages,
      list: () => ({ data: [thread], cursor: {} }),
      update: ({ title }) => { thread.title = title; emit("session.renamed", { title }) },
    },
    event: { subscribe({ types, signal }) {
      const events = new ReadableStream({ start(controller) {
        signal.addEventListener("abort", () => controller.close())
        stream = event => { if (types.includes(event.type)) controller.enqueue(event) }
      } })
      return events
    } },
    experimental: { generate: { text: async input => {
      calls.push(input)
      return { text: await api.answer() }
    } } },
  }
  function emit(type, data) {
    stream({ type, data: { sessionID: thread.id, ...data } })
    return flush()
  }
  const api = {
    thread, calls, stored, messages, emit,
    answer: () => "Build a chess game",
    async reload() { await cleanup?.(); cleanup = await setup(app, options) },
    async rename(title) { thread.title = title; await emit("session.renamed", { title }) },
    async regenerate() {
      const event = { sessionID: thread.id }
      await hook(event)
      if (event.result && event.result !== thread.title) await api.rename(event.result)
    },
    async turn(text) {
      messages.push({ type: "user", id: `m${messages.length}`, text })
      await emit("session.execution.succeeded")
    },
    controls: () => controls,
    async preview() { return (await controls.preview()).items[0] },
  }
  await api.reload()
  return api
}

test("native first title, local gate, KEEP decision, deduplication and active model", async () => {
  const f = await fixture()
  delete f.thread.title
  f.messages.push({ type: "user", id: "original", text: "Build a chess game" })
  await f.regenerate()
  await f.emit("session.execution.succeeded")
  await f.turn("Add chess pieces to the game")
  await f.turn("go ahead")
  await f.emit("session.idle")
  await f.emit("session.execution.failed")
  expect(f.calls).toHaveLength(1)
  f.answer = () => "KEEP"
  await f.turn("Make the board backgrounds lighter")
  expect(f.thread.title).toBe("Build a chess game")
  f.thread.model = { providerID: "mock", id: "fallback" }
  f.answer = () => "Draft a privacy policy"
  await f.turn("Write a privacy policy for my app")
  await f.emit("session.execution.succeeded")
  expect(f.calls).toHaveLength(3)
  expect(f.calls.at(-1).model).toEqual(f.thread.model)
  expect(f.thread.title).toBe("Draft a privacy policy")
  expect((await f.preview()).mode).toBe("auto")
  expect(JSON.stringify([...f.stored])).not.toContain("privacy")
})

test("old threads stay untouched and native regeneration resumes manual titles across reloads", async () => {
  const f = await fixture({ model: "other/tiny#low" })
  await f.turn("Build a chess game")
  expect(f.calls).toHaveLength(0)
  await f.regenerate()
  expect(f.calls[0].model).toEqual({ providerID: "other", id: "tiny", variant: "low" })
  await f.rename("Mine")
  await f.reload()
  await f.turn("Add analytics to the dashboard")
  expect(f.calls).toHaveLength(1)
  expect((await f.preview()).mode).toBe("paused")
  f.answer = () => "Mine"
  await f.regenerate()
  await f.reload()
  await f.controls().model({ value: "session" })
  f.answer = () => "Fix the login screen"
  await f.turn("Fix the login screen")
  expect(f.thread.title).toBe("Fix the login screen")
  expect(f.calls.at(-1).model.id).toBe("first")
})

test("manual edits during generation win and edits while unloaded stay protected", async () => {
  const f = await fixture()
  await f.turn("Build a chess game")
  await f.regenerate()
  f.answer = () => { f.thread.title = "Mine"; return "New title" }
  await f.turn("Plan the release party")
  await f.reload()
  await f.turn("Translate this book into Italian")
  expect(f.calls).toHaveLength(2)
  expect(f.thread.title).toBe("Mine")
  expect((await f.preview()).mode).toBe("paused")
})

test("explicitly disabling manual protection applies only to enrolled threads", async () => {
  const f = await fixture({ protectManualTitles: false })
  await f.turn("Build a chess game")
  expect(f.calls).toHaveLength(0)
  await f.regenerate()
  await f.rename("Chess")
  f.answer = () => "Review a product launch"
  await f.turn("Review a product launch")
  expect(f.thread.title).toBe("Review a product launch")
})

test("a newer turn makes an in-flight rename stale", async () => {
  const f = await fixture()
  await f.turn("Build a chess game")
  await f.regenerate()
  f.answer = () => { f.thread.time.busy++; return "Stale result" }
  await f.turn("Write a travel guide")
  expect(f.thread.title).toBe("Build a chess game")
  expect(f.calls).toHaveLength(2)
})

test("bulk selection checks preview freshness, respects pauses and enrolls only once", async () => {
  const f = await fixture()
  await f.turn("Build a chess game")
  const before = await f.preview()
  expect(before.mode).toBe("unknown")
  const change = (record, action) => f.controls().change({ ...record, action })
  f.thread.time.updated++
  expect((await change(before, "refresh")).status).toBe("skipped")
  const current = await f.preview()
  expect((await change(current, "refresh")).status).toBe("enabled")
  expect((await change(current, "refresh")).status).toBe("skipped")
  await f.emit("session.execution.succeeded")
  await f.turn("yes")
  expect(f.calls).toHaveLength(1)
  await f.turn("Review the app store screenshots")
  expect(f.calls).toHaveLength(2)
  await change(await f.preview(), "pause")
  expect((await change(await f.preview(), "refresh")).status).toBe("skipped")
  await f.turn("Prepare a new recipe")
  expect(f.calls).toHaveLength(2)
})

test("refresh reports safe failure categories and preserves the existing title until a successful retry", async () => {
  const f = await fixture()
  await f.turn("Build a chess game")
  const before = await f.preview()
  const refresh = () => f.controls().change({ ...before, action: "refresh" })
  for (const [error, reason] of [
    [{ status: 429, message: "You've hit your weekly limit · private details" }, "weekly"],
    [{ reason: "rate_limit" }, "rate"],
    [{ status: 401 }, "auth"],
    [{ reason: "overloaded" }, "busy"],
    [{ message: "private provider error" }, "provider"],
  ]) {
    f.answer = () => { throw error }
    expect(await refresh()).toEqual({ status: "failed", reason })
    expect(await f.preview()).toEqual(before)
  }
  f.answer = () => "KEEP"
  expect(await refresh()).toEqual({ status: "failed", reason: "invalid" })
  f.answer = () => "Build a chess game"
  expect(await refresh()).toEqual({ status: "enabled", title: "Build a chess game" })
})

test("regenerate and bulk refresh can use a visible reply after compaction without waking on synthetic input", async () => {
  for (const action of ["regenerate", "refresh", "enable"]) {
    const f = await fixture()
    f.messages.push(
      { type: "compaction", status: "completed", summary: "private summary" },
      { type: "synthetic", text: "private automation" },
      { type: "assistant", id: "a1", finish: "stop", content: [
        { type: "reasoning", text: "private reasoning" },
        { type: "tool", text: "private output" },
        { type: "text", text: "The chess game is ready. ```private code```" },
      ] },
    )
    if (action === "regenerate") await f.regenerate()
    else expect((await f.controls().change({ ...await f.preview(), action })).status).toBe("enabled")
    expect((await f.preview()).mode).toBe("auto")
    if (action !== "enable") {
      expect(f.calls[0].prompt).toContain("The chess game is ready.")
      expect(f.calls[0].prompt).not.toContain("private")
    }
    f.messages.push({ type: "assistant", id: "a2", finish: "stop", content: [{ type: "text", text: "New scheduled run" }] })
    await f.emit("session.execution.succeeded")
    expect(f.calls).toHaveLength(action === "enable" ? 0 : 1)
    f.answer = () => "Review the travel itinerary"
    await f.turn("Review the travel itinerary")
    expect(f.thread.title).toBe("Review the travel itinerary")
  }
})

test("a summary and tool calls alone are insufficient for regeneration", async () => {
  const f = await fixture()
  f.messages.push(
    { type: "compaction", status: "completed", summary: "private" },
    { type: "assistant", id: "a1", finish: "tool-calls", content: [{ type: "text", text: "Checking" }] },
  )
  await f.regenerate()
  expect(f.calls).toHaveLength(0)
  expect((await f.preview()).mode).toBe("unknown")
})

test("ignore child, archived, busy and out-of-folder threads", async () => {
  const f = await fixture()
  await f.turn("Build a chess game")
  await f.regenerate()
  const original = structuredClone(f.thread)
  for (const override of [{ parentID: "child" }, { time: { archived: 5 } },
    { time: { busy: 3 } }, { location: { directory: "/other" } }]) {
    Object.assign(f.thread, original, { parentID: undefined }, override)
    expect(await f.preview()).toBeUndefined()
    await f.turn("Plan a skiing trip")
  }
  expect(f.calls).toHaveLength(1)
})

test("avoid sending tools, reasoning, files and code blocks to the title model", async () => {
  const f = await fixture()
  await f.turn("Review changes ```private```")
  f.messages.push({ type: "assistant", content: [
    { type: "tool", text: "private" }, { type: "reasoning", text: "private" }, { type: "text", text: "Reviewed" },
  ] })
  await f.regenerate()
  expect(f.calls[0].prompt).not.toContain("private")
  expect(f.calls[0].prompt).toContain("Reviewed")
  expect(cleanTitle("KEEP")).toBeUndefined()
  expect(cleanTitle("Do this\nthen that")).toBeUndefined()
  expect(cleanTitle("“Fix uploads”")).toBe("Fix uploads")
  expect(cleanTitle("a".repeat(200))).toHaveLength(60)
  expect(parseModel("mock/org/model")).toEqual({ providerID: "mock", id: "org/model" })
  expect(likelyShift({ title: "整理資料", previous: "", request: "作成新的旅行計畫" })).toBe(true)
})
