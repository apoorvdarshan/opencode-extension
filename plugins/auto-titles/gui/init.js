const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")

module.exports = plugin.defineWindow(ctx => {
  const server = ctx.GetService("Server")
  const dialog = ctx.GetService("Dialog")
  const tabs = ctx.GetService("Tabs")
  const models = ctx.GetService("Models")
  const changed = ctx.CreateSignal()
  const pageSize = 7
  let page = 0
  let rows = []
  let scope
  let progress = ""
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
    dialog.Open("refresh")
  })

  async function refresh(selected) {
    if (running || !selected.length) return
    running = true
    stop = false
    let enabled = 0
    let attempted = 0
    let failed = 0
    try {
      for (const row of selected) {
        if (stop || !dialog.IsOpen("refresh")) break
        progress = `Refreshing ${++attempted} of ${selected.length}…`
        changed.Fire()
        try {
          if ((await change(row, "refresh")).status === "enabled") {
            row.done = true
            row.selected = false
            enabled++
          }
        } catch {
          failed++
        }
      }
    } finally {
      progress = `${enabled} enabled · ${attempted - enabled - failed} skipped · ${failed} failed · ${selected.length - attempted} remaining`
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
      const go = delta => { page += delta; changed.Fire() }
      const select = value => {
        for (const row of rows) row.selected = !row.done && value
        changed.Fire()
      }
      return ui.col({ pad: 16, gap: 12, w: "full" }, [
        ui.text(scope.directory, { color: "text-weak", size: 12 }),
        ui.text("These titles may be handwritten. Refresh replaces the selected titles once and enables future updates when the goal changes."),
        ui.text(`One request per selection · ${model === "session" ? "Each thread’s model" : model}`, { color: "text-weak", size: 12 }),
        ui.row({ gap: 8 }, [
          button(`Select all ${rows.length}`, () => select(true), running),
          button("Clear", () => select(false), running || !selected.length, "ghost"),
        ]),
        ...rows.slice(page * pageSize, (page + 1) * pageSize).map(row => ui.checkbox({
          key: row.id, text: row.title || "Untitled thread", checked: row.selected,
          description: row.done ? "Auto-rename enabled" : new Date(row.updated).toLocaleString(),
          disabled: running || !!row.done,
          onChange: view.Handler(e => { row.selected = !!e.checked; changed.Fire() }),
        })),
        ui.row({ gap: 8 }, [
          button("Previous", () => go(-1), !page),
          ui.text(`${page + 1} / ${count}`, { color: "text-weak" }),
          button("Next", () => go(1), page + 1 >= count),
        ]),
        ui.text(progress || `${selected.length} selected`, { color: "text-weak", size: 12 }),
        ui.row({ gap: 8 }, running ? [
          button("Stop after this thread", () => { stop = true }),
        ] : [
          button("Close", () => dialog.Close()),
          button(`Refresh and enable (${selected.length})`, () => task.spawn(() => refresh(selected)), !selected.length, "primary"),
        ]),
      ])
    }),
  })
})
