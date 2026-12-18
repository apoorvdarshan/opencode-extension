const string = { type: "string" }
const object = properties => ({
  type: "object", properties, required: Object.keys(properties), additionalProperties: false,
})
const thread = { id: string, title: string, updated: { type: "number" } }

// One refresh per call so Desktop can show progress and stop between requests.
export function registerControls(ctx, handlers) {
  return ctx.rpc.register({
    id: "opencode-auto-titles",
    events: {},
    methods: {
      preview: {
        input: { ...object({ id: string }), required: [] },
        output: object({ items: { type: "array", items: object({ ...thread, mode: string }) }, model: string }),
      },
      change: {
        input: object({ ...thread, action: { type: "string", enum: ["pause", "enable", "refresh"] } }),
        output: { ...object({ status: string, reason: string, title: string }), required: ["status"] },
      },
      model: { input: { ...object({ value: string }), required: [] }, output: object({ model: string }) },
    },
  }, handlers)
}
