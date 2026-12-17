import { resolveConnector } from "./connectors.ts"
import { CONNECTOR_IDS, parsePluginConfig, type ConnectorId } from "./config.ts"
import type { Plugin } from "@opencode-ai/plugin/promise/plugin"
import { flexibleInput, editImageInput, generateImageInput } from "./schema.ts"
import { runImageTool } from "./run.ts"
import { prepareImageTools } from "./tool-context.ts"

// Keep SDK imports type-only: the host supplies its own Effect runtime.
export default {
  id: "opencode-image-gen",
  async setup(ctx, options = ctx.options) {
    const config = parsePluginConfig(options)
    await ctx.tool.transform((tools) => {
      tools.add({
        name: "generate_image",
        description:
          "Generate a brand-new raster image from a text prompt through the configured AI image-generation connector. This is generative AI, not local image processing. It accepts no source images; use edit_image for reference-guided generation. Set directory and file_name separately. The new output stays inside the session working directory and is returned as file content.",
        input: flexibleInput(generateImageInput),
        options: { codemode: false },
        execute: async (input, tool) => runImageTool(ctx, tool, "generate", input, config),
      })

      tools.add({
        name: "edit_image",
        description:
          "Generate a new raster image through the configured AI image-generation connector, guided by a prompt and local reference images. The reference files are uploaded to the connector and never modified; the result is saved as a separate file. Do not use this tool for local or deterministic operations such as crop, resize, rotate, compress, or format conversion. Set directory and file_name separately; output stays inside the session working directory and is returned as file content.",
        input: flexibleInput(editImageInput),
        options: { codemode: false },
        execute: async (input, tool) => runImageTool(ctx, tool, "edit", input, config),
      })
      tools.add({
        name: "list_image_models",
        description: "List selectable image model IDs, default and settings for a connected provider. Only reported fields came from its catalog; remaining values are plugin defaults. No images generated.",
        input: { type: "object", additionalProperties: false, required: ["connector"],
          properties: { connector: { type: "string", enum: [...CONNECTOR_IDS] } } },
        options: { codemode: false },
        execute: async input => {
          const id = (input as { connector: ConnectorId }).connector
          if (!CONNECTOR_IDS.includes(id)) throw new Error("Unknown image connector")
          const connector = await resolveConnector(ctx.integration, id, config)
          const catalog = await connector.catalog()
          return { content: [{ type: "text", text: JSON.stringify({ connector: id, ...catalog }, null, 2) }] }
        },
      })
    })
    await ctx.session.hook("context", (event) => prepareImageTools(ctx.integration, config, event))
  },
} satisfies Plugin
