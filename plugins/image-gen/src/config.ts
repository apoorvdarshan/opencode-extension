export const CONNECTOR_IDS = ["openai", "xai", "google"] as const
export const DEFAULT_OPENAI_MODEL = "gpt-image-2.6-sunburst"

export type ConnectorId = (typeof CONNECTOR_IDS)[number]

export interface PluginConfig {
  primaryConnector?: ConnectorId
  fallbackConnector?: ConnectorId
  openaiModel?: string
  openaiDispatcherModel?: string
  xaiModel?: string
  googleModel?: string
}

const isConnectorId = (value: string): value is ConnectorId =>
  (CONNECTOR_IDS as readonly string[]).includes(value)

export const parsePluginConfig = (options: Readonly<Record<string, unknown>>): PluginConfig => {
  const config: PluginConfig = {}
  if (options.openaiModel !== undefined) {
    if (typeof options.openaiModel !== "string" || options.openaiModel !== options.openaiModel.trim() ||
        !/^gpt-image-[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(options.openaiModel)) {
      throw new Error("openaiModel must be a GPT Image model ID, such as gpt-image-2.6-sunburst.")
    }
    config.openaiModel = options.openaiModel
  }
  if (options.openaiDispatcherModel !== undefined) {
    const model = options.openaiDispatcherModel
    if (typeof model !== "string" || model !== model.trim() || !/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(model) ||
        model.startsWith("gpt-image-")) {
      throw new Error("openaiDispatcherModel must be a Codex chat model ID, such as gpt-6.1-sol.")
    }
    config.openaiDispatcherModel = model
  }
  if (options.xaiModel !== undefined) {
    const model = options.xaiModel
    if (typeof model !== "string" || !/^grok-[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(model)) {
      throw new Error("xaiModel must be a Grok image model ID.")
    }
    config.xaiModel = model
  }
  if (options.googleModel !== undefined) {
    const model = options.googleModel
    if (typeof model !== "string" || model !== model.trim() || !/^gemini-[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(model)) {
      throw new Error("googleModel must be a Gemini image model ID, such as gemini-3-pro-image.")
    }
    config.googleModel = model
  }
  const primary = options.primaryConnector
  if (primary !== undefined) {
    if (typeof primary !== "string" || !isConnectorId(primary)) {
      throw new Error(`primaryConnector must be one of: ${CONNECTOR_IDS.join(", ")}.`)
    }
    config.primaryConnector = primary
  }
  const fallback = options.fallbackConnector
  if (fallback === undefined || fallback === null || fallback === false) {
    return config
  }
  if (typeof fallback !== "string" || !isConnectorId(fallback)) {
    throw new Error(
      `fallbackConnector must be false or one of: ${CONNECTOR_IDS.join(", ")}.`,
    )
  }
  return { ...config, fallbackConnector: fallback }
}

export const connectorCandidates = (
  currentProvider: string | undefined,
  config: PluginConfig,
): ConnectorId[] => {
  const result: ConnectorId[] = []
  const primary = config.primaryConnector ?? currentProvider
  if (primary && isConnectorId(primary)) result.push(primary)
  if (config.fallbackConnector && !result.includes(config.fallbackConnector)) {
    result.push(config.fallbackConnector)
  }
  return result
}
