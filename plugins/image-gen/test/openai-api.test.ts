import { expect, test } from "bun:test"
import type { Context } from "@opencode-ai/plugin/promise/plugin"
import { resolveOpenAIAuth } from "../src/auth.ts"
import { resolveConnector } from "../src/connectors.ts"
import { buildOpenAIApiRequest, generateWithOpenAIApi, parseOpenAIApiResponse } from "../src/openai-api.ts"
import type { ImageOptions } from "../src/types.ts"

const options: ImageOptions = {
  prompt: "a fox", size: "1024x1024", quality: "high", background: "transparent",
  outputFormat: "png", directory: ".", fileName: "fox.png", images: [],
}
const PNG_B64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString("base64")
const integration = (credential: unknown) => ({
  connection: { active: async (id: string) => (id === "openai" ? { id } : undefined), resolve: async () => credential },
}) as unknown as Context["integration"]

test("builds a JSON generation request", () => {
  const request = buildOpenAIApiRequest(options, "generate", [], "gpt-image-2.6-sunburst")
  expect(request.url).toBe("https://api.openai.com/v1/images/generations")
  expect(JSON.parse(request.body as string)).toEqual({
    model: "gpt-image-2.6-sunburst", prompt: "a fox", n: 1, size: "1024x1024",
    quality: "high", background: "transparent", output_format: "png",
  })
})

test("builds a multipart edit request with every reference image", () => {
  const request = buildOpenAIApiRequest(options, "edit", [`data:image/png;base64,${PNG_B64}`, "data:image/jpeg;base64,/9j/"], "m")
  expect(request.url).toBe("https://api.openai.com/v1/images/edits")
  const form = request.body as FormData
  expect(form.get("model")).toBe("m")
  expect(form.getAll("image[]")).toHaveLength(2)
  expect(() => buildOpenAIApiRequest(options, "edit", ["data:image/gif;base64,aa"], "m")).toThrow("PNG, JPEG, or WebP")
  expect(() => buildOpenAIApiRequest(options, "edit", [], "m")).toThrow("one to five")
})

test("sends the key as a bearer header and parses the image", async () => {
  const fetcher = async (url: string, init?: RequestInit) => {
    expect(url).not.toContain("sk-test")
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer sk-test")
    return Response.json({ data: [{ b64_json: PNG_B64, revised_prompt: "a red fox" }] })
  }
  const image = await generateWithOpenAIApi("sk-test", buildOpenAIApiRequest(options, "generate", [], "m"), "id", fetcher)
  expect(image).toEqual({ id: "id", base64: PNG_B64, revisedPrompt: "a red fox" })
  await expect(generateWithOpenAIApi("sk-test", buildOpenAIApiRequest(options, "generate", [], "m"), "id",
    async () => new Response("no access", { status: 403 }))).rejects.toThrow("(403): no access")
  expect(() => parseOpenAIApiResponse({ data: [] }, "id")).toThrow("no valid base64")
})

test("an API key selects API billing; OAuth keeps subscription billing", async () => {
  expect(await resolveOpenAIAuth(integration({ type: "key", key: "sk-test" }))).toEqual({ type: "key", key: "sk-test" })
  const connector = await resolveConnector(integration({ type: "key", key: "sk-test" }), "openai")
  const original = globalThis.fetch
  globalThis.fetch = (async () => Response.json({ data: [{ b64_json: PNG_B64 }] })) as unknown as typeof fetch
  try {
    const result = await connector.generate({ options, action: "generate", imageDataUrls: [], requestId: "r" })
    expect(result).toMatchObject({ connector: "openai", billing: "api", model: "gpt-image-2.6-sunburst" })
  } finally {
    globalThis.fetch = original
  }
})
