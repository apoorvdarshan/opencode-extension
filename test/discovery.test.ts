import { afterEach, expect, test } from "bun:test"
import sharp from "sharp"
import type { Context } from "@opencode-ai/plugin/promise/plugin"
import { resolveGoogleAuth } from "../src/auth.ts"
import { parsePluginConfig } from "../src/config.ts"
import { resolveConnector } from "../src/connectors.ts"
import { imageCatalog, rankImages } from "../src/discovery.ts"

const original = globalThis.fetch
afterEach(() => { globalThis.fetch = original })
const integration = (credential: unknown) => ({
  connection: { active: async () => ({ id: "test" }), resolve: async () => credential },
}) as unknown as Context["integration"]
const input: Parameters<Awaited<ReturnType<typeof resolveConnector>>["generate"]>[0] = {
  options: { prompt: "test", size: "auto", quality: "auto", background: "auto", outputFormat: "png",
    directory: ".", fileName: "test.png", images: [] },
  action: "generate", imageDataUrls: [] as string[], requestId: "test",
}

test("orders numeric versions and excludes preview, unrelated and path-like IDs", () => {
  expect(rankImages("openai", ["gpt-image-2.9", "gpt-image-2.10", "gpt-image-3-preview",
    "gpt-7", "gpt-image-4/abc"], "gpt-image-2.9")).toEqual(["gpt-image-2.10", "gpt-image-2.9"])
})

test("Gemini requires a key, follows pagination, and reports the actual fallback", async () => {
  await expect(resolveGoogleAuth(integration({ type: "oauth", access: "fixture" }), {})).rejects.toThrow("Gemini API key")
  const seen: string[] = []
  globalThis.fetch = (async (url, init) => {
    seen.push(String(url))
    expect(new Headers(init?.headers).get("x-goog-api-key")).toBe("fixture")
    if (seen.length === 1) return Response.json({ models: [{ name: "models/gemini-9-pro-image" }], nextPageToken: "more" })
    if (seen.length === 2) return Response.json({ models: [{ name: "models/gemini-4-flash-image", supportedGenerationMethods: ["generateContent"] }] })
    if (seen.length === 3) return new Response("", { status: 404 })
    const data = (await sharp({ create: { width: 1, height: 1, channels: 3, background: "white" } }).png().toBuffer()).toString("base64")
    return Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data } }] } }] })
  }) as typeof fetch
  const connector = await resolveConnector(integration({ type: "key", key: "fixture" }), "google")
  const result = await connector.generate(input)
  expect(seen.join(" ")).not.toContain("fixture")
  expect(seen[1]).toContain("pageToken=more")
  expect(seen[2]).toContain("gemini-4-flash-image:")
  expect(seen[3]).toContain(result.model + ":")
  expect(result.model).toBe("gemini-3.1-flash-image")
})

test.each(["key", "oauth"])("OpenAI %s selects images separately from chat and shares the catalog", async type => {
  const payload = Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "discovery-test" } })).toString("base64url")
  const access = `fixture.${payload}.test`
  const connector = await resolveConnector(integration({ type, access, key: "fixture" }), "openai")
  const seen: string[] = []
  globalThis.fetch = (async (url, init) => {
    seen.push(String(url))
    expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${type === "key" ? "fixture" : access}`)
    if (!init?.body) return Response.json({ data: [{ id: "gpt-image-4" }, { id: "chat" }] })
    const body = JSON.parse(String(init.body))
    if (type === "oauth") expect(body.model).toBe("chat")
    expect(type === "key" ? body.model : body.tools[0].model).toBe("gpt-image-4")
    return new Response("test stop", { status: 429 })
  }) as typeof fetch
  await expect(connector.generate(input)).rejects.toThrow("429")
  expect(seen).toHaveLength(2)
  expect(seen[0]).toContain(type === "key" ? "api.openai.com/v1/models" : "chatgpt.com/backend-api/codex/models")
})

test("xAI pin overrides discovery; concurrent catalog reads share a request per credential", async () => {
  const config = parsePluginConfig({ xaiModel: "grok-imagine-image-7" })
  const connector = await resolveConnector(integration({ type: "key", key: "pin" }), "xai", config)
  let reads = 0
  globalThis.fetch = (async (_url, init) => {
    if (!init?.body) {
      reads++
      return Response.json({ data: [{ id: "grok-imagine-image-8" }] })
    }
    expect(JSON.parse(String(init.body)).model).toBe(config.xaiModel)
    return new Response("test stop", { status: 429 })
  }) as typeof fetch
  await expect(connector.generate(input)).rejects.toThrow("429")
  expect(reads).toBe(1)
  await Promise.all(["one", "two", "one"].map(key => imageCatalog("xai", key)))
  expect(reads).toBe(3)
})

test("auto prefers the newest stable version, then the quality variant", () => {
  expect(rankImages("openai", ["gpt-image-3-flare", "gpt-image-3-sunburst", "gpt-image-4-preview"], "gpt-image-3-flare")[0]).toBe("gpt-image-3-sunburst")
  expect(rankImages("google", ["gemini-3-flash-image", "gemini-3-pro-image"], "gemini-3-flash-image")[0]).toBe("gemini-3-pro-image")
  expect(rankImages("xai", ["grok-imagine-image-2.0", "grok-imagine-image-3.0"], "grok-imagine-image-2.0")[0]).toBe("grok-imagine-image-3.0")
})
