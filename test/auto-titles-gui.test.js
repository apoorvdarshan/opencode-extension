import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import manifest from "../package.json"

const folder = new URL("../plugins/auto-titles/gui/", import.meta.url)

test("Desktop manifest matches the published package", () => {
  expect(manifest.exports["./gui-experimental"]).toBe("./plugins/auto-titles/gui/plugin.toml")
  const toml = Bun.TOML.parse(readFileSync(new URL("plugin.toml", folder), "utf8"))
  expect(toml.version).toBe(manifest.version)
  expect(toml.capabilities).toEqual(["server-write"])
})

async function preview({ model = "session", results = [] } = {}) {
  const commands = {}
  const changes = []
  const items = ["unknown", "unknown", "paused", "auto"].map((mode, i) => ({
    id: String(i), title: `Thread ${i}`, mode, updated: 123,
  }))
  let dialog, open
  const services = {
    Tabs: { List: () => [{ active: true, directory: "/project", server: "local" }] },
    Dialog: { Open: id => { open = id }, IsOpen: id => open === id },
    Server: { async RpcAsync(id, method, input, scope) {
      if (method === "change") changes.push({ id, scope, input })
      const output = method === "preview" ? { items, model } : results.shift() ?? { status: "enabled" }
      return { ok: true, json: { output } }
    } },
  }
  const ctx = {
    GetService: name => services[name],
    CreateSignal: () => ({ Fire() {}, Version: () => 1 }),
    AddCommand: command => { commands[command.id] = command.run },
    AddDialog: spec => { dialog = spec },
  }
  const ui = {
    col: (_, children) => children.flat(), row: (_, children) => children.flat(),
    text: (text, props) => ({ text, ...props }), checkbox: props => props, button: props => props,
  }
  runInNewContext(readFileSync(new URL("init.js", folder), "utf8"), {
    module: {}, task: { spawn: fn => fn() },
    require: name => name === "@opencode/plugin" ? { defineWindow: setup => setup(ctx) } : ui,
  })
  const view = { Memo: (_, version, render) => render(), Handler: fn => fn }
  const find = text => dialog.render(view).find(row => row.text === text || row.label === text)
  const line = text => dialog.render(view).find(row => row.text === text)
  await commands["refresh-old"]()
  expect(open).toBe(dialog.id)
  return { find, line, changes }
}

test("Desktop refresh starts unchecked, excludes protected threads and submits only selected previews", async () => {
  const { find, line, changes } = await preview()
  expect(find("Refresh replaces selected titles, even manual ones.")).toMatchObject({ wrap: true, w: "full" })
  expect(line("Thread 1")).toMatchObject({ truncate: true, minW: 0, help: "Thread 1" })
  expect(find("Refresh and enable (0)").disabled).toBe(true)
  expect(find("Thread 0").checked).toBe(false)
  expect(find("Thread 2")).toBeUndefined()
  expect(find("Thread 3")).toBeUndefined()
  find("Thread 1").onChange({ checked: true })
  expect(changes).toHaveLength(0)
  await find("Refresh and enable (1)").onPress()
  expect(changes).toEqual([{
    id: "opencode-auto-titles",
    scope: { directory: "/project", server: "local", timeout: 90 },
    input: { id: "1", title: "Thread 1", updated: 123, action: "refresh" },
  }])
  expect(find("Thread 1").disabled).toBe(true)
})

test("a weekly limit leaves only failed selections checked and shows the updated title on success", async () => {
  const { find, changes } = await preview({ results: [
    { status: "failed", reason: "weekly" }, { status: "enabled", title: "Review login changes" },
  ] })
  find("Select all 2").onPress()
  await find("Refresh and enable (2)").onPress()
  expect(find("Weekly limit reached")).toBeDefined()
  expect(find("Weekly limit reached. Retry later or choose another title model.").wrap).toBe(true)
  expect(find("Thread 0").checked).toBe(true)
  expect(find("Review login changes").disabled).toBe(true)
  expect(find("1 enabled · 0 skipped · 1 failed · 0 remaining")).toBeDefined()
  await find("Refresh and enable (1)").onPress()
  expect(changes.map(c => c.input.id)).toEqual(["0", "1", "0"])
  expect(find("Weekly limit reached")).toBeUndefined()
})

test("stop on a shared model limit and leave unattempted rows selected", async () => {
  const { find, changes } = await preview({ model: "mock/limited", results: [{ status: "failed", reason: "quota" }] })
  find("Select all 2").onPress()
  await find("Refresh and enable (2)").onPress()
  expect(changes).toHaveLength(1)
  expect(find("0 enabled · 0 skipped · 1 failed · 1 remaining")).toBeDefined()
  expect(find("Thread 1").checked).toBe(true)
})
