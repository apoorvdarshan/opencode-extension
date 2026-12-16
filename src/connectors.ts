import { imageCatalog, rankImages } from "./discovery.ts"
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
  return {
    model: config.openaiModel ?? `auto (fallback: ${DEFAULT_OPENAI_MODEL})`,
    async generate({ options, action, imageDataUrls, requestId }: ConnectorInput): Promise<ConnectorResult> {
      if (options.aspectRatio !== undefined || options.resolution !== undefined) {
        throw new Error("aspect_ratio and resolution are not supported by the OpenAI image connector.")
      }
      const model = config.openaiModel ?? rankImages("openai", resolved.type === "key"
        ? await imageCatalog("openai", resolved.key)
        : await selector.catalog(resolved.auth), DEFAULT_OPENAI_MODEL)[0] ?? DEFAULT_OPENAI_MODEL
      if (resolved.type === "key") {
        const request = buildOpenAIApiRequest(options, action, imageDataUrls, model)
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
  return {
    model: config.xaiModel ?? `auto (fallback: ${XAI_IMAGE_MODEL})`,
    async generate({ options, action, imageDataUrls, requestId }: ConnectorInput): Promise<ConnectorResult> {
      const request = buildXaiRequest(options, action, imageDataUrls)
      const model = config.xaiModel ??
        rankImages("xai", await imageCatalog("xai", auth.bearer), XAI_IMAGE_MODEL)[0] ?? XAI_IMAGE_MODEL
      request.model = model
      const image = await generateWithXai(auth.bearer, request, action, options.outputFormat, requestId)
      return { image, connector: "xai", model, billing: auth.billing }
    },
  }
}

const google = async (integration: Context["integration"], config: PluginConfig) => {
  const auth = await resolveGoogleAuth(integration)
  return {
    model: config.googleModel ?? `auto (fallback: ${DEFAULT_GOOGLE_MODEL})`,
    async generate({ options, action, imageDataUrls, requestId }: ConnectorInput): Promise<ConnectorResult> {
      const discovered = config.googleModel ? [] : rankImages("google", await imageCatalog("google", auth.key), DEFAULT_GOOGLE_MODEL)
      const models = [...new Set([...discovered, ...googleModelCandidates(config.googleModel)])]
      const { model, ...image } = await generateWithGoogle(
        auth.key,
        models,
        id => buildGoogleRequest(options, action, imageDataUrls, id),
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
  if (currentProvider !== candidates[0]) {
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
