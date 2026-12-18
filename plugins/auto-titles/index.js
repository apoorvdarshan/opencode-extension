import { createHash } from "node:crypto"
import { cleanTitle, conversation, likelyShift, parseModel, promptFor } from "./context.js"
import { registerControls } from "./rpc.js"

const digest = value => createHash("sha256").update(value ?? "").digest("hex")
const key = id => `auto-titles/thread/${id}`
const busy = session => (session.time.busy ?? 0) > (session.time.idle ?? 0)
const warn = () => console.warn("Auto Titles: could not complete the title check. Check the title model and OpenCode plugin settings.")

// Provider messages can contain request data. Only send known categories to Desktop.
function failureReason(error) {
  const message = error?.message ?? ""
  if (/weekly (?:usage )?limit/i.test(message)) return "weekly"
  if (/quota|credit balance|usage limit|insufficient credits/i.test(message)) return "quota"
  if (error?.reason === "rate_limit" || error?.status === 429) return "rate"
  if (error?.reason === "authentication" || [401, 403].includes(error?.status)) return "auth"
  if (error?.reason === "overloaded" || error?.status === 503) return "busy"
  if (["TimeoutError", "AbortError"].includes(error?.name)) return "timeout"
  if (["Generate.ModelNotFoundError", "Generate.UnsupportedModelError"].includes(error?._tag)) return "model"
  return "provider"
}

export async function setup(ctx, options) {
  const configured = options.model ?? "session"
  parseModel(configured)
  if (options.protectManualTitles !== undefined && typeof options.protectManualTitles !== "boolean") {
    throw new TypeError("autoTitles.protectManualTitles must be a boolean")
  }
  const protect = options.protectManualTitles !== false
  const controller = new AbortController()
  const { signal } = controller
  const { storage, location } = ctx
  const modelKey = `auto-titles/model/${digest(location.directory)}`
  const modelName = async () => (await storage.get(modelKey)) ?? configured
  const inFolder = session => session.location.directory === location.directory
  const eligible = session => inFolder(session) && !session.parentID && !session.time.archived
  const get = sessionID => ctx.session.get({ sessionID })
  const read = sessionID => storage.get(key(sessionID))
  const save = (sessionID, data) => storage.set(key(sessionID), data)
  const active = (session, state) => !!state?.title && (!protect || state.title === digest(session.title))

  // The event stream covers every loaded folder. Serialize per thread without
  // holding up the stream or other threads during a model request.
  const pending = new Map()
  function run(id, action) {
    const job = (pending.get(id) ?? Promise.resolve()).catch(() => {}).then(() => {
      if (!signal.aborted) return action()
    }).finally(() => {
      if (pending.get(id) === job) pending.delete(id)
    })
    pending.set(id, job)
    return job
  }

  async function generate(session, context, mode, fallbackModel) {
    const model = parseModel(await modelName()) ?? context.model ?? fallbackModel
    if (signal.aborted) return { status: "skipped" }
    if (context.request === "") return { status: "skipped", reason: "empty" }
    if (!model) return { status: "failed", reason: "model" }
    const request = AbortSignal.any([signal, AbortSignal.timeout(60_000)])
    let title
    try {
      const { text } = await ctx.experimental.generate.text({
        model, prompt: promptFor(context, mode === "automatic"),
      }, { signal: request })
      title = cleanTitle(text)
    } catch (error) {
      if (mode !== "refresh") throw error
      return { status: "failed", reason: failureReason(request.reason ?? error) }
    }
    if (!title) return mode === "refresh" ? { status: "failed", reason: "invalid" } : { status: "skipped" }
    if (signal.aborted) return { status: "skipped" }
    const current = await get(session.id)
    if (!eligible(current) || current.title !== session.title ||
        current.time.busy !== session.time.busy ||
        (mode !== "native" && (busy(current) || current.time.updated !== session.time.updated))) return { status: "skipped" }
    return { title }
  }

  // OpenCode calls this hook for initial naming and native Regenerate title.
  // It commits the result itself and discards it if a user renamed meanwhile.
  await ctx.session.hook("title", async event => {
    if (event.result !== undefined) return
    const { sessionID } = event
    await run(sessionID, async () => {
      const session = await get(sessionID)
      if (!eligible(session)) return
      event.result = ""
      const context = conversation(session, await ctx.session.context({ sessionID }))
      if (!context) return
      const { title } = await generate(session, context, "native", event.model)
      if (!title) return
      await save(sessionID, { title: digest(title), last: context.id })
      event.result = title
    }).catch(warn)
  })

  async function completed(sessionID) {
    const state = await read(sessionID)
    if (!state?.title) return
    const session = await get(sessionID)
    if (!eligible(session) || busy(session) || session.outcome !== "succeeded" || !active(session, state)) return
    const context = conversation(session, await ctx.session.context({ sessionID }))
    if (!context?.request || state.last === context.id) return
    await save(sessionID, { ...state, last: context.id })
    if (!likelyShift(context)) return
    const { title } = await generate(session, context, "automatic")
    if (!title || title === session.title || signal.aborted) return
    await ctx.session.update({ sessionID, title })
    await save(sessionID, { title: digest(title), last: context.id })
  }

  async function renamed({ sessionID, title }) {
    const state = await read(sessionID)
    if (state?.title && (!protect || state.title === digest(title))) return
    const session = await get(sessionID)
    if (inFolder(session) && !session.parentID && session.title === title) {
      await save(sessionID, { paused: true })
    }
  }

  const registration = await registerControls(ctx, {
    async preview({ id } = {}) {
      const items = []
      let cursor
      do {
        const page = id ? { data: [await get(id)], cursor: {} }
          : await ctx.session.list(cursor ? { cursor, limit: 100 } : { directory: location.directory, limit: 100 })
        const candidates = page.data.filter(s => eligible(s) && !busy(s))
        const states = await Promise.all(candidates.map(s => read(s.id)))
        candidates.forEach((s, i) => {
          const state = states[i]
          items.push({
            id: s.id, title: s.title ?? "", updated: s.time.updated,
            mode: active(s, state) ? "auto" : state ? "paused" : "unknown",
          })
        })
        cursor = page.cursor.next
      } while (cursor && !signal.aborted)
      return { items, model: await modelName() }
    },
    async model({ value }) {
      if (value === undefined) return { model: await modelName() }
      if (value === "config") await storage.remove(modelKey)
      else {
        parseModel(value)
        await storage.set(modelKey, value)
      }
      return { model: await modelName() }
    },
    change({ id, title, updated, action }) {
      return run(id, async () => {
        const session = await get(id)
        const state = await read(id)
        if (!eligible(session) || busy(session) || (session.title ?? "") !== title ||
            session.time.updated !== updated) return { status: "skipped" }
        if (action === "pause") {
          await save(id, { paused: true })
          return { status: "paused" }
        }
        if (action === "refresh" && state) return { status: "skipped" }
        const context = conversation(session, await ctx.session.context({ sessionID: id }))
        if (!context) return { status: "skipped", reason: "empty" }
        const result = action === "refresh" ? await generate(session, context, "refresh") : { title }
        if (result.status) return result
        const next = result.title
        if (!next || signal.aborted) return { status: "skipped" }
        if (next !== title) await ctx.session.update({ sessionID: id, title: next })
        await save(id, { title: digest(next), last: context.id })
        return { status: "enabled", title: next }
      })
    },
  })

  const types = ["session.execution.succeeded", "session.renamed", "session.deleted"]
  void (async () => {
    for await (const event of ctx.event.subscribe({ types, signal })) {
      if (event.location && !inFolder(event)) continue
      const id = event.data.sessionID
      void run(id, () => {
        if (event.type === "session.deleted") return storage.remove(key(id))
        if (event.type === "session.renamed") return renamed(event.data)
        return completed(id)
      }).catch(warn)
    }
  })().catch(() => { if (!signal.aborted) warn() })
  return async () => {
    controller.abort()
    await registration.dispose()
  }
}
