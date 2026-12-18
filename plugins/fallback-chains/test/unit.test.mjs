// Unit tests for model-fallback. They load the real plugin file through its
// public surface: setup() runs against a fake context and the captured "retry"
// hook is driven with fake failures. Nothing is sent to any provider.
//
//   node --test test/unit.test.mjs     (from the plugin's folder)
import assert from "node:assert/strict"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import plugin from "../index.js"

console.error = () => {} // the plugin reports every switch on stderr

const efforts = (...ids) => ids.map((id) => ({ id }))
const FULL = efforts("low", "medium", "high", "xhigh", "max")

function catalogue() {
  const model = (providerID, id, variants = FULL, enabled = true) => ({ providerID, id, variants, enabled })
  return [
    model("claude-agent", "fable"),
    model("claude-agent", "opus"),
    model("claude-agent", "sonnet"),
    model("claude-agent", "haiku"),
    model("claude-agent", "claude-fable-5-1"),
    model("claude-agent", "claude-opus-5"),
    model("anthropic", "claude-fable-5-2"),
    model("anthropic", "claude-fable-5-2-fast"),
    model("anthropic", "claude-opus-5-5"),
    model("anthropic", "claude-opus-5-5-fast"),
    model("anthropic", "claude-sonnet-5-5"),
    model("anthropic", "claude-haiku-5-5"),
    model("opencode-go", "deepseek-v4.1-flash", efforts("low", "high", "max")),
    model("opencode-go", "deepseek-v4-pro", efforts("high", "max")),
    model("opencode-go", "glm-5.4", efforts("low", "high", "max")),
    model("openai", "gpt-6.2-sol"),
    model("a", "1", []),
    model("b", "1", []),
  ]
}

const CHAINS = {
  "claude-agent": ["claude-agent/fable", "claude-agent/opus", "opencode-go/deepseek-*-pro#max"],
  anthropic: ["anthropic/fable", "anthropic/opus", "opencode-go/deepseek-*-pro#max"],
}

async function load(options, { models = catalogue(), sessionModels = {} } = {}) {
  const state = { hook: undefined, switches: [], models, sessionModels }
  const ctx = {
    options,
    session: {
      hook: async (name, handler) => {
        assert.equal(name, "retry")
        state.hook = handler
        return { dispose: async () => {} }
      },
      get: async ({ sessionID }) => ({ id: sessionID, model: state.sessionModels[sessionID] }),
      switchModel: async ({ sessionID, model }) => {
        state.switches.push({ sessionID, model })
        state.sessionModels[sessionID] = model
      },
    },
    model: { list: async () => ({ data: state.models }) },
  }
  await plugin.setup(ctx)
  return state
}

const RATE_LIMIT = { type: "provider.rate-limit", message: "Rate limit exceeded", status: 429 }

async function fail(state, sessionID, model, error = RATE_LIMIT) {
  state.sessionModels[sessionID] ??= model
  const event = { sessionID, agent: "build", model, error, attempt: 1, decision: { retry: false } }
  await state.hook(event)
  return event
}

const quiet = { log: false }

test("claude-agent chain: fable -> opus -> deepseek pro at max -> exhausted", async () => {
  const state = await load({ chains: CHAINS, ...quiet })

  let event = await fail(state, "s1", { providerID: "claude-agent", id: "fable", variant: "max" })
  assert.deepEqual(state.switches.at(-1).model, { providerID: "claude-agent", id: "opus" })
  assert.deepEqual(event.decision, { retry: true, delay: 0 })

  event = await fail(state, "s1", { providerID: "claude-agent", id: "opus" })
  assert.deepEqual(state.switches.at(-1).model, { providerID: "opencode-go", id: "deepseek-v4-pro", variant: "max" })
  assert.deepEqual(event.decision, { retry: true, delay: 0 })

  event = await fail(state, "s1", { providerID: "opencode-go", id: "deepseek-v4-pro", variant: "max" })
  assert.equal(state.switches.length, 2, "nothing left after the last entry")
  assert.deepEqual(event.decision, { retry: false }, "decision untouched when exhausted")
})

test("anthropic chain resolves family names to the newest non-fast version", async () => {
  const state = await load({ chains: CHAINS, ...quiet })
  await fail(state, "s1", { providerID: "anthropic", id: "claude-fable-5-2", variant: "high" }, { type: "x", message: "Overloaded", status: 529 })
  assert.deepEqual(state.switches.at(-1).model, { providerID: "anthropic", id: "claude-opus-5-5" })
})

test("a model outside its provider's chain starts at the first entry", async () => {
  const state = await load({ chains: CHAINS, ...quiet })
  await fail(state, "s1", { providerID: "anthropic", id: "claude-sonnet-5-5" })
  assert.deepEqual(state.switches.at(-1).model, { providerID: "anthropic", id: "claude-fable-5-2" })
})

test("a -fast model counts as its family's entry", async () => {
  const state = await load({ chains: CHAINS, ...quiet })
  await fail(state, "s1", { providerID: "anthropic", id: "claude-fable-5-2-fast" })
  assert.deepEqual(state.switches.at(-1).model, { providerID: "anthropic", id: "claude-opus-5-5" })
})

test("an explicit versioned model counts as its family's entry", async () => {
  const state = await load({ chains: CHAINS, ...quiet })
  await fail(state, "s1", { providerID: "claude-agent", id: "claude-fable-5-1", variant: "high" })
  assert.deepEqual(state.switches.at(-1).model, { providerID: "claude-agent", id: "opus" })
})

test("does not switch on sign-in errors or bad requests", async () => {
  const state = await load({ chains: CHAINS, ...quiet })
  const model = { providerID: "claude-agent", id: "fable" }
  for (const error of [
    { type: "provider.auth", message: "Invalid API key", status: 401 },
    { type: "provider.rate-limit", message: "rate limit", status: 401 },
    { type: "provider.invalid-request", message: "Unknown parameter: foo", status: 400 },
    { type: "provider.auth", message: "Claude Code is not logged in" },
    { type: "provider.auth", message: "Sign-in unavailable", status: 503 },
    { type: "provider.content-filter", message: "Content unavailable" },
    { type: "provider.invalid-request", message: "messages: text content blocks must be non-empty", status: 422 },
    { type: "unknown", message: "socket hang up" },
  ]) {
    const event = await fail(state, "s1", model, error)
    assert.deepEqual(event.decision, { retry: false }, JSON.stringify(error))
  }
  assert.equal(state.switches.length, 0)
})

test("switches on limit, billing, overload and server errors", async () => {
  for (const error of [
    { type: "provider.rate-limit", message: "Too many requests", status: 429 },
    { type: "provider.error", message: "Payment required", status: 402 },
    { type: "provider.error", message: "Internal server error", status: 500 },
    { type: "provider.error", message: "Service unavailable", status: 503 },
    { type: "provider.error", message: "Overloaded", status: 529 },
    { type: "provider.invalid-request", message: "Your credit balance is too low to access the Anthropic API.", status: 400 },
    { type: "provider.rate-limit", message: "slow down" },
    { type: "provider.error", message: "You have hit your usage limit for this period" },
    { type: "provider.error", message: "Quota exceeded for this billing cycle", status: 403 },
    { type: "provider.error", message: "The model is overloaded. Please try again later." },
  ]) {
    const state = await load({ chains: CHAINS, ...quiet })
    const event = await fail(state, "s1", { providerID: "claude-agent", id: "fable" }, error)
    assert.deepEqual(event.decision, { retry: true, delay: 0 }, JSON.stringify(error))
    assert.equal(state.switches.length, 1, JSON.stringify(error))
  }
})

test("a failed side request on another model does not move the session", async () => {
  const state = await load({ chains: CHAINS, ...quiet }, { sessionModels: { s1: { providerID: "claude-agent", id: "opus" } } })
  const event = await fail(state, "s1", { providerID: "claude-agent", id: "haiku" })
  assert.equal(state.switches.length, 0)
  assert.deepEqual(event.decision, { retry: false })
})

test("wildcard picks the highest version and skips it when the effort is missing", async () => {
  const models = [...catalogue(), { providerID: "opencode-go", id: "deepseek-v5-pro", variants: efforts("high", "max"), enabled: true }]
  let state = await load({ chains: { "claude-agent": ["opencode-go/deepseek-*-pro#max"] }, ...quiet }, { models })
  await fail(state, "s1", { providerID: "claude-agent", id: "fable" })
  assert.deepEqual(state.switches.at(-1).model, { providerID: "opencode-go", id: "deepseek-v5-pro", variant: "max" })

  state = await load({ chains: { "claude-agent": ["opencode-go/deepseek-*-pro#ultra", "opencode-go/glm-5.4"] }, ...quiet }, { models })
  await fail(state, "s1", { providerID: "claude-agent", id: "fable" })
  assert.deepEqual(state.switches.at(-1).model, { providerID: "opencode-go", id: "glm-5.4" })
})

test("disabled and missing models are skipped", async () => {
  const models = catalogue().map((model) => (model.providerID === "claude-agent" && model.id === "opus" ? { ...model, enabled: false } : model))
  const state = await load({ chains: { "claude-agent": ["claude-agent/fable", "claude-agent/opus", "nope/missing", "opencode-go/deepseek-*-pro#max"] }, ...quiet }, { models })
  await fail(state, "s1", { providerID: "claude-agent", id: "fable" })
  assert.deepEqual(state.switches.at(-1).model, { providerID: "opencode-go", id: "deepseek-v4-pro", variant: "max" })
})

test("cross-provider retries keep the original order even with different model IDs", async () => {
  const end = "opencode-go/deepseek-*-flash#max"
  const state = await load({ ...quiet, chains: {
    openai: ["claude-agent/opus", end],
    "claude-agent": ["claude-agent/opus", "openai/gpt-*", end],
    anthropic: ["anthropic/opus", "openai/gpt-*", "anthropic/*", end],
  } })
  for (const [providerID, id, first] of [
    ["openai", "gpt-fast", "opus"],
    ["anthropic", "claude-opus-5-5", "gpt-6.2-sol"],
  ]) {
    await fail(state, id, { providerID, id })
    assert.equal(state.sessionModels[id].id, first)
    const event = await fail(state, id, state.sessionModels[id])
    assert.deepEqual(event.decision, { retry: true, delay: 0 })
    assert.deepEqual(state.sessionModels[id], { providerID: "opencode-go", id: "deepseek-v4.1-flash", variant: "max" })
  }
})

test("subscription limits survive reload and respect family, account and reset boundaries", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "model-fallback-usage-"))
  t.after(() => rm(home, { recursive: true, force: true }))
  const old = { HOME: process.env.HOME, XDG_DATA_HOME: process.env.XDG_DATA_HOME }
  t.after(() => {
    for (const [key, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  process.env.HOME = process.env.XDG_DATA_HOME = home
  const folder = join(home, "Library", "Group Containers", "Y5PE65HELJ.com.steipete.codexbar")
  await mkdir(folder, { recursive: true })
  const now = Date.now()
  t.mock.method(Date, "now", () => now)
  const hour = 3600000
  const window = (usedPercent, hours) => ({ usedPercent, resetsAt: new Date(now + hours * hour).toISOString() })
  const entries = [
    { provider: "claude", secondary: window(99, 72), usageRows: [
      { id: "claude-weekly-scoped-fable", window: window(100, 72) },
    ] },
    { provider: "codex", secondary: window(8, 144) },
  ]
  const file = join(folder, "widget-snapshot.json")
  const options = { ...quiet, codexBarUsage: true, chains: {
    mock: ["claude-agent/fable", "claude-agent/opus", "openai/gpt-*", "opencode-go/deepseek-*-flash#max"],
    openai: ["claude-agent/opus", "opencode-go/deepseek-*-flash#max"],
    anthropic: ["anthropic/opus"],
  } }
  async function next(providerID = "mock", id = "down", error) {
    const state = await load(options)
    await fail(state, "s", { providerID, id }, error)
    return state.switches[0]?.model.id
  }
  await writeFile(file, JSON.stringify({ entries }))
  assert.equal(await next(), "opus")
  entries[0].secondary = window(100, 72)
  await writeFile(file, JSON.stringify({ entries }))
  assert.equal(await next(), "gpt-6.2-sol")
  assert.equal(await next("anthropic"), "claude-opus-5-5")
  await next("openai", "gpt-6.2-sol", { type: "provider.quota" })
  assert.equal(await next(), "deepseek-v4.1-flash")
  entries[1].primary = window(100, 3)
  await writeFile(file, JSON.stringify({ entries }))
  assert.equal(await next(), "deepseek-v4.1-flash")
  await writeFile(file, "unavailable")
  Date.now.mock.mockImplementation(() => now + 2 * hour)
  assert.equal(await next(), "deepseek-v4.1-flash")
  Date.now.mock.mockImplementation(() => now + 4 * hour)
  assert.equal(await next(), "gpt-6.2-sol")
  await next("openai", "gpt-6.2-sol", { type: "provider.quota", resetsAt: now + 48 * hour })
  Date.now.mock.mockImplementation(() => now + 36 * hour)
  assert.equal(await next(), "deepseek-v4.1-flash")
  Date.now.mock.mockImplementation(() => now + 73 * hour)
  assert.equal(await next(), "fable")

  // OpenCode 2.6.4 supplies the rejected Claude window even if CodexBar is offline.
  const start = Date.now()
  const rejected = (rateLimitType, hours) => ({
    type: "provider.quota", message: "Subscription limit reached",
    response: { body: JSON.stringify({
      status: "rejected", rateLimitType, resetsAt: Math.ceil((start + hours * hour) / 1000), detail: "unrelated data",
    }) },
  })
  assert.equal(await next("claude-agent", "fable", rejected("five_hour", 2)), "gpt-6.2-sol")
  assert.equal(await next(), "gpt-6.2-sol")
  assert.equal(await next("anthropic"), "claude-opus-5-5")
  const quota = await readFile(join(home, "opencode", "model-fallback", "quota.json"), "utf8")
  assert.equal(quota.includes("unrelated data"), false)
  Date.now.mock.mockImplementation(() => start + 3 * hour)
  assert.equal(await next(), "fable")
  await next("claude-agent", "opus", rejected("seven_day_opus", 60))
  assert.equal(await next(), "fable")
  assert.equal(await next("openai", "gpt-6.2-sol"), "deepseek-v4.1-flash")
  await next("claude-agent", "fable", { type: "provider.quota", response: { body: "invalid" }, retryAfterMs: hour })
  assert.equal(await next(), "gpt-6.2-sol")
  Date.now.mock.mockImplementation(() => start + 5 * hour)
  assert.equal(await next(), "fable")
  await next("claude-agent", "fable", rejected("seven_day", 48))
  Date.now.mock.mockImplementation(() => start + 40 * hour)
  assert.equal(await next(), "gpt-6.2-sol")
  Date.now.mock.mockImplementation(() => start + 49 * hour)
  assert.equal(await next(), "fable")
  assert.equal(await next("openai", "gpt-6.2-sol"), "deepseek-v4.1-flash")
})

test("two chains cannot bounce a session back and forth", async () => {
  const state = await load({ chains: { a: ["a/1", "b/1"], b: ["b/1", "a/1"] }, ...quiet })
  await fail(state, "s1", { providerID: "a", id: "1" })
  assert.deepEqual(state.switches.at(-1).model, { providerID: "b", id: "1" })
  const event = await fail(state, "s1", { providerID: "b", id: "1" })
  assert.equal(state.switches.length, 1, "a/1 failed moments ago and is not picked again")
  assert.deepEqual(event.decision, { retry: false })

  // Another session is unaffected.
  await fail(state, "s2", { providerID: "b", id: "1" })
  assert.deepEqual(state.switches.at(-1), { sessionID: "s2", model: { providerID: "a", id: "1" } })
})

test('"*" is the chain for providers without their own', async () => {
  const state = await load({ chains: { "*": ["anthropic/opus"], "claude-agent": ["claude-agent/opus"] }, ...quiet })
  await fail(state, "s1", { providerID: "openai", id: "gpt-6.2-sol" })
  assert.deepEqual(state.switches.at(-1).model, { providerID: "anthropic", id: "claude-opus-5-5" })
})

test("a model with no chain of its own continues a chain that lists it", async () => {
  const state = await load({ chains: { "claude-agent": ["claude-agent/fable", "opencode-go/glm-5.4", "openai/gpt-6.2-sol"] }, ...quiet })
  await fail(state, "s1", { providerID: "opencode-go", id: "glm-5.4", variant: "high" })
  assert.deepEqual(state.switches.at(-1).model, { providerID: "openai", id: "gpt-6.2-sol" })
})

test("never retries the same model at another effort", async () => {
  const state = await load({ chains: { "opencode-go": ["opencode-go/deepseek-*-pro#max", "opencode-go/glm-5.4"] }, ...quiet })
  await fail(state, "s1", { providerID: "opencode-go", id: "deepseek-v4-pro", variant: "high" })
  assert.deepEqual(state.switches.at(-1).model, { providerID: "opencode-go", id: "glm-5.4" })
})

test("invalid options leave the plugin idle", async () => {
  for (const chains of [undefined, null, [], "x", {}, { anthropic: "anthropic/opus" }, { anthropic: ["no-slash", 5, "p/m#"] }]) {
    const state = await load({ chains, ...quiet })
    assert.equal(state.hook, undefined, JSON.stringify(chains))
  }
})

test("a hook failure never throws into OpenCode", async () => {
  const state = await load({ chains: CHAINS, ...quiet })
  state.models = undefined // makes ctx.model.list() return bad data
  const event = await fail(state, "s1", { providerID: "claude-agent", id: "fable" })
  assert.deepEqual(event.decision, { retry: false })
})

test("writes switches and exhaustion to the log file, without request content", async () => {
  const dir = await mkdtemp(join(tmpdir(), "model-fallback-"))
  const log = join(dir, "nested", "model-fallback.log")
  const state = await load({ chains: { "claude-agent": ["claude-agent/fable", "claude-agent/opus"] }, log })
  await fail(state, "ses_1", { providerID: "claude-agent", id: "fable", variant: "max" }, { type: "provider.rate-limit", message: "Rate limit\nexceeded", status: 429 })
  await fail(state, "ses_1", { providerID: "claude-agent", id: "opus" })
  const lines = (await readFile(log, "utf8")).trim().split("\n")
  assert.equal(lines.length, 2)
  assert.match(lines[0], /^\d{4}-\d\d-\d\dT\S+Z switch session=ses_1 agent=build from=claude-agent\/fable#max to=claude-agent\/opus status=429 type=provider\.rate-limit message="Rate limit exceeded"$/)
  assert.match(lines[1], /^\S+ exhausted session=ses_1 agent=build model=claude-agent\/opus status=429 /)
})
