import { expect, test } from "bun:test"
import type { Context } from "@opencode-ai/plugin/promise/plugin"
import sharp from "sharp"
import { resolveGoogleAuth } from "../src/auth.ts"
import { parsePluginConfig } from "../src/config.ts"
import {
  buildGoogleRequest,
  DEFAULT_GOOGLE_MODEL,
  generateWithGoogle,
  googleModelCandidates,
  parseGoogleImageResponse,
} from "../src/google.ts"
import { imageInputForConnector, parseImageToolInput } from "../src/schema.ts"
import type { ImageOptions } from "../src/types.ts"

const options: ImageOptions = {
  prompt: "a corgi", size: "auto", quality: "auto", background: "auto",
  outputFormat: "png", directory: ".", fileName: "corgi.png", images: [],
}
const png = async () => (await sharp({ create: { width: 2, height: 2, channels: 3, background: "red" } }).png().toBuffer()).toString("base64")
const reply = (data: string, text = "") => ({
  candidates: [{ content: { parts: [...(text ? [{ text }] : []), { inlineData: { mimeType: "image/png", data } }] } }],
})

test("builds generate and edit requests", () => {
  const generate = buildGoogleRequest({ ...options, aspectRatio: "16:9", resolution: "2k" }, "generate", [], DEFAULT_GOOGLE_MODEL)
  expect(generate.contents[0]!.parts).toEqual([{ text: "a corgi" }])
  expect(generate.generationConfig).toEqual({ responseModalities: ["TEXT", "IMAGE"], imageConfig: { aspectRatio: "16:9", imageSize: "2K" } })
  expect(buildGoogleRequest({ ...options, size: "1536x1024" }, "generate", [], DEFAULT_GOOGLE_MODEL).generationConfig.imageConfig)
    .toEqual({ aspectRatio: "3:2" })
  const edit = buildGoogleRequest(options, "edit", ["data:image/jpeg;base64,abcd"], DEFAULT_GOOGLE_MODEL)
  expect(edit.contents[0]!.parts).toEqual([
    { text: "Edit the provided image(s): a corgi" },
    { inlineData: { mimeType: "image/jpeg", data: "abcd" } },
  ])
})

test("rejects options Google does not support", () => {
  expect(() => buildGoogleRequest({ ...options, quality: "low" }, "generate", [], DEFAULT_GOOGLE_MODEL)).toThrow("quality auto only")
  expect(() => buildGoogleRequest({ ...options, aspectRatio: "9:20" }, "generate", [], DEFAULT_GOOGLE_MODEL)).toThrow("aspect ratios")
  expect(() => buildGoogleRequest({ ...options, resolution: "4k" }, "generate", [], "gemini-2.5-flash-image")).toThrow("Gemini 3")
  expect(() => buildGoogleRequest(options, "edit", [], DEFAULT_GOOGLE_MODEL)).toThrow("one to five")
  expect(() => buildGoogleRequest(options, "edit", ["data:image/gif;base64,aa"], DEFAULT_GOOGLE_MODEL)).toThrow("PNG, JPEG, or WebP")
})

test("google tool schema exposes only supported arguments", () => {
  const schema = imageInputForConnector("generate", "google")
  expect(schema.properties.connector.enum).toEqual(["google"])
  expect(schema.properties).not.toHaveProperty("quality")
  expect(schema.properties).not.toHaveProperty("background")
  expect((schema.properties as unknown as Record<string, { enum?: string[] }>).resolution?.enum).toEqual(["1k", "2k", "4k"])
  const base = { connector: "google", prompt: "x", directory: ".", file_name: "x.png" }
  expect(parseImageToolInput({ ...base, aspect_ratio: "4:5", resolution: "4k" }, "generate").options)
    .toMatchObject({ aspectRatio: "4:5", resolution: "4k" })
  expect(() => parseImageToolInput({ ...base, quality: "low" }, "generate")).toThrow("not supported")
  expect(() => parseImageToolInput({ ...base, aspect_ratio: "9:20" }, "generate")).toThrow("google supports aspect ratios")
})

test("parses an image and converts it to the requested format", async () => {
  const image = await parseGoogleImageResponse(reply(await png(), "here you go"), "jpeg", "id")
  expect(Buffer.from(image.base64, "base64").subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]))
  expect(image).toMatchObject({ id: "id", format: "jpeg", revisedPrompt: "here you go" })
  await expect(parseGoogleImageResponse({ candidates: [{ finishReason: "SAFETY", content: { parts: [] } }] }, "png", "id"))
    .rejects.toThrow("finishReason: SAFETY")
})

test("sends the key in a header and falls back past missing default models", async () => {
  const seen: string[] = []
  const data = await png()
  const fetcher = async (url: string, init?: RequestInit) => {
    seen.push(url)
    expect(url).not.toContain("secret")
    expect(new Headers(init?.headers).get("x-goog-api-key")).toBe("secret")
    return url.includes(DEFAULT_GOOGLE_MODEL) ? new Response("nope", { status: 404 }) : Response.json(reply(data))
  }
  const result = await generateWithGoogle("secret", googleModelCandidates(undefined), (m) => buildGoogleRequest(options, "generate", [], m), "png", "id", fetcher)
  expect(result.model).toBe("gemini-2.5-flash-image")
  expect(seen).toHaveLength(2)
})

test("a pinned model is not replaced, and other errors are not retried", async () => {
  expect(googleModelCandidates("gemini-3-pro-image")).toEqual(["gemini-3-pro-image"])
  let calls = 0
  const fetcher = async () => { calls++; return new Response("bad key", { status: 403 }) }
  await expect(generateWithGoogle("k", googleModelCandidates(undefined), (m) => buildGoogleRequest(options, "generate", [], m), "png", "id", fetcher))
    .rejects.toThrow("(403): bad key")
  expect(calls).toBe(1)
})

test("resolves the key from the OpenCode connection, then the environment", async () => {
  const integration = (credential?: unknown) => ({
    connection: {
      active: async (id: string) => (id === "google" && credential ? { id } : undefined),
      resolve: async () => credential,
    },
  }) as unknown as Context["integration"]
  expect(await resolveGoogleAuth(integration({ type: "key", key: "from-opencode" }), { GEMINI_API_KEY: "env" }))
    .toEqual({ key: "from-opencode", billing: "api" })
  expect(await resolveGoogleAuth(integration(), { GOOGLE_API_KEY: "env" })).toEqual({ key: "env", billing: "api" })
  await expect(resolveGoogleAuth(integration(), {})).rejects.toThrow("No Gemini API key")
})

test("validates googleModel", () => {
  expect(parsePluginConfig({ googleModel: "gemini-3-pro-image", fallbackConnector: "google" }))
    .toEqual({ googleModel: "gemini-3-pro-image", fallbackConnector: "google" })
  for (const value of ["", "gpt-image-2", "gemini 3", 4]) {
    expect(() => parsePluginConfig({ googleModel: value })).toThrow("googleModel must be")
  }
})
