import { expect, test } from "bun:test"
import { buildCodexRequest, CodexHttpError, generateWithDispatcher } from "../src/codex.ts"
import { parsePluginConfig } from "../src/config.ts"
import { DEFAULT_DISPATCHER_MODEL, DispatcherSelector, parseModelCatalog } from "../src/dispatcher.ts"
import type { CodexAuth, ImageOptions } from "../src/types.ts"

const auth: CodexAuth = { access: "token", accountId: "acct" }
const options: ImageOptions = {
  prompt: "a cat", size: "1024x1024", quality: "auto", background: "auto",
  outputFormat: "png", directory: ".", fileName: "cat.png", images: [],
}
const unavailable = (model: string) =>
  new CodexHttpError(400, JSON.stringify({ error: { code: "model_not_found", subreason: "model_not_in_accessible_catalog", message: `The '${model}' model is not supported when using Codex with a ChatGPT account.` } }))

const catalogFetch = (body: unknown, seen: string[] = []) =>
  (async (url: string | URL | Request, init?: RequestInit) => {
    seen.push(String(url))
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer token")
    expect(String(url)).not.toContain("token")
    return Response.json(body)
  }) as never

test("orders accessible models by priority and skips hidden ones", () => {
  expect(parseModelCatalog({
    models: [
      { slug: "mini", priority: 5 },
      { slug: "hidden", priority: 0, visibility: "hide" },
      { slug: "best", priority: 1, visibility: "list" },
      { slug: "no-api", priority: 2, supported_in_api: false },
      { priority: 3 },
    ],
  })).toEqual(["best", "mini"])
  expect(parseModelCatalog(null)).toEqual([])
  expect(parseModelCatalog({ data: [{ id: "a" }, { id: "b" }] })).toEqual(["a", "b"])
})

test("auto-selects the best accessible dispatcher and caches discovery", async () => {
  const seen: string[] = []
  const selector = new DispatcherSelector(undefined, catalogFetch({ models: [{ slug: "free-model", priority: 1 }] }, seen))
  expect(await selector.candidates(auth)).toEqual(["free-model"])
  expect(await selector.candidates(auth)).toEqual(["free-model"])
  expect(seen).toHaveLength(1)
})

test("falls back to the default dispatcher when discovery fails", async () => {
  const selector = new DispatcherSelector(undefined, (async () => { throw new Error("offline") }) as never)
  expect(await selector.candidates(auth)).toEqual([DEFAULT_DISPATCHER_MODEL])
})

test("a pinned dispatcher skips discovery", async () => {
  const selector = new DispatcherSelector("my-model", (async () => { throw new Error("must not fetch") }) as never)
  expect(await selector.candidates(auth)).toEqual(["my-model"])
})

test("moves past models the account cannot use and remembers them", async () => {
  const selector = new DispatcherSelector(undefined, catalogFetch({ models: [{ slug: "pro-only", priority: 1 }, { slug: "free-model", priority: 2 }] }))
  const tried: string[] = []
  const send = async (_auth: CodexAuth, request: { model: string }) => {
    tried.push(request.model)
    if (request.model === "pro-only") throw unavailable("pro-only")
    return { id: "ig", base64: "aGk=" }
  }
  const build = (model: string) => buildCodexRequest(options, "generate", [], "s", undefined, model)
  const result = await generateWithDispatcher(auth, selector, build, "s", send as never)
  expect(result.dispatcherModel).toBe("free-model")
  expect(tried).toEqual(["pro-only", "free-model"])
  await generateWithDispatcher(auth, selector, build, "s", send as never)
  expect(tried).toEqual(["pro-only", "free-model", "free-model"])
})

test("does not retry other failures", async () => {
  const selector = new DispatcherSelector(undefined, catalogFetch({ models: [{ slug: "a" }, { slug: "b" }] }))
  let calls = 0
  const send = async () => { calls++; throw new CodexHttpError(500, "server error") }
  await expect(generateWithDispatcher(auth, selector, (m) => buildCodexRequest(options, "generate", [], "s", undefined, m), "s", send as never))
    .rejects.toThrow("server error")
  expect(calls).toBe(1)
})

test("explains how to pin a model when none are accessible", async () => {
  const selector = new DispatcherSelector("pinned")
  const send = async () => { throw unavailable("pinned") }
  await expect(generateWithDispatcher(auth, selector, (m) => buildCodexRequest(options, "generate", [], "s", undefined, m), "s", send as never))
    .rejects.toThrow('openaiDispatcherModel')
})

test("validates openaiDispatcherModel", () => {
  expect(parsePluginConfig({ openaiDispatcherModel: "gpt-6.1-sol" })).toEqual({ openaiDispatcherModel: "gpt-6.1-sol" })
  for (const value of [null, 3, "", " gpt", "gpt-image-2", "a/b"]) {
    expect(() => parsePluginConfig({ openaiDispatcherModel: value })).toThrow("openaiDispatcherModel must be")
  }
})

test("reports plans without Codex image generation instead of trying every model", async () => {
  const selector = new DispatcherSelector(undefined, catalogFetch({ models: [{ slug: "a" }, { slug: "b" }] }))
  let calls = 0
  const send = async () => {
    calls++
    throw new CodexHttpError(400, JSON.stringify({ error: { message: "Tool choice 'image_generation' not found in 'tools' parameter.", param: "tool_choice" } }))
  }
  await expect(generateWithDispatcher(auth, selector, (m) => buildCodexRequest(options, "generate", [], "s", undefined, m), "s", send as never))
    .rejects.toThrow("not available to this ChatGPT account")
  expect(calls).toBe(1)
})
