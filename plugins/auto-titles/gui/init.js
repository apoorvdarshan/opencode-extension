const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")

const failures = {
  weekly: "Weekly limit reached",
  quota: "Provider quota exhausted",
  rate: "Too many requests",
  auth: "Check provider sign-in",
  busy: "Provider temporarily busy",
  timeout: "Request timed out",
  model: "Title model unavailable",
  invalid: "Model returned no usable title",
  provider: "Title model request failed",
  connection: "Couldn’t confirm the result. Reopen to check.",
}

function timestamp(updated) {
  const date = new Date(updated)
  const pad = n => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} · ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

module.exports = plugin.defineWindow(ctx => {
  const server = ctx.GetService("Server")
  const dialog = ctx.GetService("Dialog")
  const tabs = ctx.GetService("Tabs")
  const models = ctx.GetService("Models")
  const changed = ctx.CreateSignal()
  const pageSize = 5
  let page = 0
  let rows = []
  let scope
  let progress = ""
  let notice = ""
  let stop = false
  let running = false
  let model = "session"

  async function rpc(method, input = {}) {
    const result = await server.RpcAsync("opencode-auto-titles", method, input, {
      directory: scope.directory, server: scope.server, timeout: 90,
    })
    const output = result.json?.output ?? result.json?.data?.output
    if (!result.ok || !output) throw new Error("Auto Titles unavailable")
    return output
  }

  function command(id, title, handler) {
    ctx.AddCommand({
      id, title, group: "Auto Titles",
      run: () => task.spawn(async () => {
        if (running) return
        scope = tabs.List().find(tab => tab.active)
        if (!scope?.directory) return dialog.AlertAsync({ title: "Open a project first" })
        running = true
        try {
          await handler()
        } catch {
          await dialog.AlertAsync({
            title: "Auto Titles unavailable",
            body: "Check that Auto Titles is enabled in this folder and the server is connected.",
          })
        } finally {
          running = false
          changed.Fire()
        }
      }),
    })
  }

  const change = ({ id, title, updated }, action) => rpc("change", { id, title, updated, action })

  command("toggle", "Toggle auto-rename for this thread", async () => {
    const thread = scope.sessionId && (await rpc("preview", { id: scope.sessionId })).items[0]
    if (!thread) return dialog.AlertAsync({ title: "Open a thread and wait for its reply to finish" })
    const action = thread.mode === "auto" ? "pause" : "enable"
    const { status } = await change(thread, action)
    await dialog.AlertAsync({
      title: status === "paused" ? "Auto-rename paused" : status === "enabled"
        ? "Auto-rename enabled for future goal changes" : "Thread changed or empty. Try again after a reply.",
    })
  })

  command("model", "Choose title model for this folder", async () => {
    const current = await rpc("model")
    const value = await dialog.SelectAsync({
      title: "Title model",
      body: "This provider receives excerpts of recent messages for titles in this folder. Your chat model stays the same.",
      placeholder: "Search models", value: current.model,
      options: [
        { label: "Use each thread’s model", value: "session" },
        { label: "Reset to plugin configuration", value: "config" },
        ...models.List().map(m => ({
          label: m.name, description: `${m.providerId}/${m.modelId}`, value: `${m.providerId}/${m.modelId}`,
        })),
      ],
    })
    if (value) await rpc("model", { value })
  })

  command("refresh-old", "Refresh old titles", async () => {
    const { items, model: selectedModel } = await rpc("preview")
    model = selectedModel
    rows = items.filter(item => item.mode === "unknown").map(item => ({ ...item, selected: false }))
    if (!rows.length) return dialog.AlertAsync({ title: "No older threads to refresh in this folder" })
    page = 0
    progress = ""
    notice = ""
    dialog.Open("refresh")
  })

  async function refresh(selected) {
    if (running || !selected.length) return
    running = true
    stop = false
    notice = ""
    let enabled = 0
    let attempted = 0
    let failed = 0
    try {
      for (const row of selected) {
        if (stop || !dialog.IsOpen("refresh")) break
        progress = `Refreshing ${++attempted} of ${selected.length}…`
        row.detail = "Refreshing…"
        row.failed = false
        changed.Fire()
        let result
        try {
          result = await change(row, "refresh")
        } catch {
          result = { status: "failed", reason: "connection" }
        }
        if (result.status === "enabled") {
          row.done = true
          row.title = result.title || row.title
          row.detail = "Auto-rename enabled"
          row.selected = false
          enabled++
        } else if (result.status === "skipped") {
          row.detail = result.reason === "empty" ? "Skipped · No message text" : "Skipped · Thread changed or busy"
          row.selected = false
          row.done = true
        } else {
          row.failed = true
          row.detail = failures[result.reason] || failures.provider
          failed++
          const quota = ["weekly", "quota", "rate"].includes(result.reason)
          if (quota) {
            notice = `${row.detail}. Retry later or choose another title model.`
            // A pinned model applies to every row. Session models can differ.
            if (model !== "session") break
          } else if (!notice) notice = row.detail
        }
      }
    } finally {
      progress = `${enabled} enabled · ${attempted - enabled - failed} skipped · ${failed} failed · ${selected.length - attempted} remaining`
      const firstFailure = rows.findIndex(row => row.failed && row.selected)
      if (firstFailure >= 0) page = Math.floor(firstFailure / pageSize)
      running = false
      changed.Fire()
    }
  }

  ctx.AddDialog({
    id: "refresh", title: "Refresh old titles", size: "normal",
    render: view => view.Memo("titles", changed.Version(), () => {
      const count = Math.ceil(rows.length / pageSize)
      const selected = rows.filter(row => row.selected)
      /** @param {ButtonVariant} [variant] */
      const button = (text, onPress, disabled = false, variant = "neutral") =>
        ui.button({ text, variant, disabled, size: "small", onPress: view.Handler(onPress) })
      const go = delta => { page = Math.max(0, Math.min(count - 1, page + delta)); changed.Fire() }
      const available = rows.filter(row => !row.done).length
      const select = value => {
        for (const row of rows) row.selected = !row.done && value
        changed.Fire()
      }
      const line = (text, props = {}) => ui.text(text, {
        w: "full", minW: 0, truncate: true, help: text, size: 12, color: "text-weak", ...props,
      })
      const threadRow = row => {
        const title = row.title || "Untitled thread"
        const disabled = running || !!row.done
        const toggle = value => {
          if (running || row.done) return
          row.selected = value
          changed.Fire()
        }
        return ui.row({ key: row.id, w: "full", minW: 0, align: "start" }, [
          ui.checkbox({
            text: "", label: title, w: 24, checked: row.selected, disabled,
            onChange: view.Handler(e => toggle(!!e.checked)),
          }),
          ui.col({
            grow: 1, shrink: true, minW: 0, gap: 2,
            ...(!disabled && { cursor: "pointer", onPress: view.Handler(() => toggle(!row.selected)) }),
          }, [
            line(title, { size: 13, color: "text-base" }),
            line(row.detail || timestamp(row.updated), { color: row.failed ? "status-danger-strong" : "text-weak" }),
          ]),
        ])
      }
      return ui.col({ pad: 16, gap: 10, w: "full", minW: 0 }, [
        ui.text("Refresh old titles", { weight: "semibold", size: 15, color: "text-strong" }),
        line(scope.directory),
        ui.col({ w: "full", minW: 0 }, [
          ui.text("Refresh replaces selected titles, even manual ones.", { w: "full", wrap: true }),
          ui.text("Titles then update when the goal changes.", { w: "full", wrap: true }),
        ]),
        line(`One request per thread · ${model === "session" ? "Each thread’s model" : model}`),
        ui.row({ gap: 8, align: "center", wrap: true }, [
          button(`Select all ${available}`, () => select(true), running || !available),
          button("Clear", () => select(false), running || !selected.length, "ghost"),
          ui.text(`${selected.length} selected`, { color: "text-weak", size: 12 }),
        ]),
        ...rows.slice(page * pageSize, (page + 1) * pageSize).map(threadRow),
        ui.row({ gap: 8, align: "center", wrap: true }, [
          button("Previous", () => go(-1), !page),
          ui.text(`${page + 1} / ${count}`, { color: "text-weak" }),
          button("Next", () => go(1), page + 1 >= count),
        ]),
        ...(progress ? [ui.text(progress, { w: "full", wrap: true, size: 12 })] : []),
        ...(notice ? [ui.text(notice, { w: "full", wrap: true, size: 12, color: "status-danger-strong" })] : []),
        ui.row({ gap: 8, wrap: true, justify: "end" }, running ? [
          button(stop ? "Stopping…" : "Stop after this thread", () => { stop = true; changed.Fire() }, stop),
        ] : [
          button("Close", () => dialog.Close()),
          button(`Refresh and enable (${selected.length})`, () => task.spawn(() => refresh(selected)), !selected.length, "primary"),
        ]),
      ])
    }),
  })
})
