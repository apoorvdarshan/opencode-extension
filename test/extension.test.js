import { expect, test } from "bun:test"
import extension from "../index.js"

const fallbackChains = { chains: { mock: ["mock/first", "mock/next"] }, log: false }

async function load(options) {
  const tools = []
  const hooks = []
  const cleanup = await extension.setup({
    options,
    tool: { transform: async register => register({ add: tool => tools.push(tool.name) }) },
    session: { hook: async name => hooks.push(name) },
    location: { directory: "/mock" },
    event: { subscribe: async function* () {} },
    rpc: { register: async () => ({ dispose() {} }) },
  })
  await cleanup?.()
  return { tools, hooks }
}

const imageTools = ["generate_image", "edit_image", "list_image_models"]

test("the default install provides image tools without enabling retries", async () => {
  expect(extension.id).toBe("opencode-extension")
  expect(await load()).toEqual({ tools: imageTools, hooks: ["context", "title"] })
})

test("all features register once and receive their own settings", async () => {
  expect(await load({ imageGen: { primaryConnector: "openai" }, fallbackChains }))
    .toEqual({ tools: imageTools, hooks: ["context", "retry", "title"] })
  await expect(load({ imageGen: { primaryConnector: "unknown" } })).rejects.toThrow("primaryConnector")
})

test("disabled features skip registration and provider-specific validation", async () => {
  const imageGen = { enabled: false, primaryConnector: "unknown" }
  const autoTitles = { enabled: false, model: "invalid" }
  expect(await load({ imageGen, fallbackChains, autoTitles })).toEqual({ tools: [], hooks: ["retry"] })
  expect(await load({ imageGen, autoTitles, fallbackChains: { ...fallbackChains, enabled: false } }))
    .toEqual({ tools: [], hooks: [] })
})

test("misconfigured toggles do not silently enable tools or cross-provider retries", async () => {
  await expect(load({ imageGen: false })).rejects.toThrow("imageGen")
  await expect(load({ autoTitles: true })).rejects.toThrow("autoTitles")
  await expect(load({ autoTitles: { model: "bad" } })).rejects.toThrow("autoTitles.model")
  await expect(load({ fallbackChains: { ...fallbackChains, enabled: "false" } })).rejects.toThrow("fallbackChains")
})

test("legacy Git installs retain flat connector settings", async () => {
  await expect(load({ primaryConnector: "unknown" })).rejects.toThrow("primaryConnector")
  expect(await load({ fallbackConnector: "xai" })).toEqual({ tools: imageTools, hooks: ["context", "title"] })
})
