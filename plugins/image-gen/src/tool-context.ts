import type { Context } from "@opencode-ai/plugin/promise/plugin"
import type { SessionContext } from "@opencode-ai/plugin/promise/session"
import type { PluginConfig } from "./config.ts"
import { resolveImageConnector } from "./connectors.ts"
import { imageInputForConnector } from "./schema.ts"

const actions = { generate_image: "generate", edit_image: "edit" } as const

export const prepareImageTools = async (
  integration: Context["integration"],
  config: PluginConfig,
  event: SessionContext,
): Promise<void> => {
  const names = (Object.keys(actions) as Array<keyof typeof actions>).filter((name) => event.tools[name])
  if (!names.length) return

  try {
    const connector = await resolveImageConnector(integration, config, event.model.providerID)
    const fallback = connector.fallback
      ? `Using ${connector.id} image fallback. Reason: ${connector.fallback.reasons.join("\n")}`
      : ""
    if (fallback) event.system.push({ type: "text", text: fallback })
    // No provider request during a chat turn. After listing, expose the cached IDs
    // and the union of their settings. Execution validates the selected model.
    const catalog = await connector.catalog(true)
    for (const name of names) {
      const tool = event.tools[name]!
      const schema = imageInputForConnector(actions[name], connector.id)
      const props = schema.properties as Record<string, { enum?: readonly string[]; maxItems?: number; type: string }>
      const models = catalog.models.filter(m => name !== "edit_image" || m.options.maxReferences !== 0)
      if (models.some(m => m.source === "catalog")) props.model.enum = models.map(m => m.model)
      if (models.length) {
        if (props.images) props.images.maxItems = Math.max(...models.map(m => m.options.maxReferences ?? 5))
        for (const key of ["size", "quality", "aspect_ratio", "resolution", "background", "output_format"] as const) {
          if (!props[key]) continue
          const values = models.flatMap(m => m.options[key] ?? [])
          if (values.length) props[key].enum = [...new Set(values)]
        }
      } else {
        delete event.tools[name]
        continue
      }
      const current = catalog.default && models.find(m => m.model === catalog.default)
      const label = current && current.source !== "fallback" ? current.model : models[0]?.source === "catalog" ? models[0].model : connector.model
      event.tools[name] = {
        description: `${tool.description} Selected connector: ${connector.id}; image model: ${label}. ${fallback} Call this tool directly, not through execute.`,
        input: schema,
      }
    }
  } catch (error) {
    for (const name of names) delete event.tools[name]
    event.system.push({
      type: "text",
      text: `Image tools are unavailable for this request. ${error instanceof Error ? error.message : String(error)}`,
    })
  }
}
