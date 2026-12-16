import { imageCatalog, modelSelection } from "./discovery.ts"
import { validateModel } from "./capabilities.ts"
import type { Context } from "@opencode-ai/plugin/promise/plugin"
import { resolveGoogleAuth, resolveOpenAIAuth, resolveXaiAuth } from "./auth.ts"
import { buildOpenAIApiRequest, generateWithOpenAIApi } from "./openai-api.ts"
import { buildGoogleRequest, DEFAULT_GOOGLE_MODEL, generateWithGoogle, googleModelCandidates } from "./google.ts"
import { buildXaiRequest, generateWithXai, XAI_IMAGE_MODEL } from "./xai.ts"
import { buildCodexRequest, generateWithDispatcher } from "./codex.ts"
import { DispatcherSelector } from "./dispatcher.ts"
import {
  CONNECTOR_IDS,
  DEFAULT_OPENAI_MODEL,
  connectorCandidates,
  type ConnectorId,
  type PluginConfig,
} from "./config.ts"
import { ConnectorUnavailableError } from "./errors.ts"
import type { GeneratedImage, ImageAction, ImageOptions } from "./types.ts"

interface ConnectorInput {
  model?: string
  options: ImageOptions
  action: ImageAction
  imageDataUrls: string[]
  requestId: string
}

interface ConnectorResult {
  image: GeneratedImage
  connector: ConnectorId
  model: string
  billing: "subscription" | "api"
}

// One selector per pinned setting, so discovery results are reused across calls.
const selectors = new Map<string, DispatcherSelector>()
const selectorFor = (pinned: string | undefined): DispatcherSelector => {
  const key = pinned ?? ""
  let selector = selectors.get(key)
  if (!selector) {
    selector = new DispatcherSelector(pinned)
    selectors.set(key, selector)
  }
  return selector
}

const openai = async (integration: Context["integration"], config: PluginConfig) => {
  const resolved = await resolveOpenAIAuth(integration)
  const selector = selectorFor(config.openaiDispatcherModel)
  const catalog = async (cachedOnly = false) => modelSelection("openai", resolved.type === "key"
    ? await imageCatalog("openai", resolved.key, cachedOnly)
    : (await selector.catalog(resolved.auth, cachedOnly)).images, [DEFAULT_OPENAI_MODEL], config.openaiModel)
  return {
    catalog,
    model: config.openaiModel ?? `auto (fallback: ${DEFAULT_OPENAI_MODEL})`,
    async generate({ model: requested, options, action, imageDataUrls, requestId }: ConnectorInput): Promise<ConnectorResult> {
      if (options.aspectRatio !== undefined || options.resolution !== undefined) {
        throw new Error("aspect_ratio and resolution are not supported by the OpenAI image connector.")
      }
      const [choice] = (await catalog()).select(requested, action === "edit")
      const model = choice.id
      const limits = validateModel("openai", choice, options, imageDataUrls.length)
      if (resolved.type === "key") {
        const request = buildOpenAIApiRequest(options, action, imageDataUrls, model, limits)
        const image = await generateWithOpenAIApi(resolved.key, request, requestId)
        return { image, connector: "openai", model, billing: "api" }
      }
      const { dispatcherModel: _, ...image } = await generateWithDispatcher(
        resolved.auth,
        selector,
        dispatcher => buildCodexRequest(options, action, imageDataUrls, requestId, model, dispatcher),
        requestId,
      )
      return { image, connector: "openai", model, billing: "subscription" }
    },
  }
}

const xai = async (integration: Context["integration"], config: PluginConfig) => {
  const auth = await resolveXaiAuth(integration)
  const catalog = async (cachedOnly = false) => modelSelection("xai", await imageCatalog("xai", auth.bearer, cachedOnly), [XAI_IMAGE_MODEL], config.xaiModel)
  return {
    catalog,
    model: config.xaiModel ?? `auto (fallback: ${XAI_IMAGE_MODEL})`,
    async generate({ model: requested, options, action, imageDataUrls, requestId }: ConnectorInput): Promise<ConnectorResult> {
      if (options.background !== "auto") throw new Error("xAI supports background auto only.")
      const [choice] = (await catalog()).select(requested, action === "edit")
      const model = choice.id
      const limits = validateModel("xai", choice, options, imageDataUrls.length)
      const request = buildXaiRequest(options, action, imageDataUrls, limits)
      request.model = model
      const image = await generateWithXai(auth.bearer, request, action, options.outputFormat, requestId)
      return { image, connector: "xai", model, billing: auth.billing }
    },
  }
}

const google = async (integration: Context["integration"], config: PluginConfig) => {
  const auth = await resolveGoogleAuth(integration)
  const catalog = async (cachedOnly = false) => modelSelection("google", await imageCatalog("google", auth.key, cachedOnly), googleModelCandidates(undefined), config.googleModel)
  return {
    catalog,
    model: config.googleModel ?? `auto (fallback: ${DEFAULT_GOOGLE_MODEL})`,
    async generate({ model: requested, options, action, imageDataUrls, requestId }: ConnectorInput): Promise<ConnectorResult> {
      const choices = (await catalog()).select(requested, action === "edit")
      const { model, ...image } = await generateWithGoogle(
        auth.key,
        choices.map(choice => choice.id),
        id => {
          const limits = validateModel("google", choices.find(choice => choice.id === id)!, options, imageDataUrls.length)
          return buildGoogleRequest(options, action, imageDataUrls, id, limits)
        },
        options.outputFormat,
        requestId,
      )
      return { image, connector: "google", model, billing: auth.billing }
    },
  }
}

const unavailableMessage = (provider: string | undefined): string => {
  const current = provider ? `"${provider}"` : "the current session"
  return (
    `No image generation connector is available for ${current}. ` +
    `Configure fallbackConnector (${CONNECTOR_IDS.join(", ")}) or switch to a supported provider.`
  )
}

export const resolveConnector = async (
  integration: Context["integration"],
  id: ConnectorId,
  config: PluginConfig = {},
) => {
  const resolve = { openai, xai, google }[id]
  return { id, ...await resolve(integration, config) }
}

export const resolveImageConnector = async (
  integration: Context["integration"],
  config: PluginConfig,
  currentProvider: string | undefined,
) => {
  const candidates = connectorCandidates(currentProvider, config)
  if (candidates.length === 0) {
    throw new ConnectorUnavailableError(
      currentProvider ?? "unknown",
      unavailableMessage(currentProvider),
    )
  }

  let unavailable: ConnectorUnavailableError | undefined
  const reasons: string[] = []
  if (!config.primaryConnector && currentProvider !== candidates[0]) {
    reasons.push(`No image connector is registered for session provider ${currentProvider ?? "(unset)"}.`)
  }
  for (const id of candidates) {
    try {
      const connector = await resolveConnector(integration, id, config)
      return { ...connector, fallback: reasons.length ? { connector: id, reasons: [...reasons] } : undefined }
    } catch (error) {
      if (!(error instanceof ConnectorUnavailableError)) throw error
      unavailable = error
      reasons.push(error.message)
    }
  }

  if (unavailable) throw new ConnectorUnavailableError(unavailable.connector, reasons.join("\n"))
  throw new ConnectorUnavailableError(
    currentProvider ?? "unknown",
    unavailableMessage(currentProvider),
  )
}

export const generateWithConnector = async (
  ctx: Context,
  config: PluginConfig,
  currentProvider: string | undefined,
  options: ImageOptions,
  action: ImageAction,
  imageDataUrls: string[],
  requestId: string,
): Promise<ConnectorResult> => {
  const connector = await resolveImageConnector(ctx.integration, config, currentProvider)
  return connector.generate({ options, action, imageDataUrls, requestId })
}
