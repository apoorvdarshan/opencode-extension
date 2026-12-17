import type { CodexAuth, GeneratedImage, ImageAction, ImageOptions } from "./types.ts"
import { DEFAULT_OPENAI_MODEL } from "./config.ts"
import { DEFAULT_DISPATCHER_MODEL, isImageToolUnavailableError, isModelUnavailableError, type DispatcherSelector } from "./dispatcher.ts"

export const CODEX_RESPONSES_URL = "https://chatgpt.com/backend-api/codex/responses"
// The dispatcher must support ChatGPT/Codex OAuth, independently of the image model.
// It is chosen per account by DispatcherSelector; this is the offline default.
export const RESPONSE_MODEL = DEFAULT_DISPATCHER_MODEL
export const ORIGINATOR = "opencode-image-gen"

interface CodexContentItem {
  type: "input_text" | "input_image"
  text?: string
  image_url?: string
}

export interface CodexRequest {
  model: string
  store: boolean
  stream: boolean
  instructions: string
  input: Array<{ role: "user"; content: CodexContentItem[] }>
  tools: Array<{
    type: "image_generation"
    model: string
    moderation: "auto"
    output_compression: number
    output_format: string
    quality: string
    size: string
    background: string
  }>
  tool_choice: { type: "image_generation" }
  parallel_tool_calls: boolean
  prompt_cache_key: string
}

const instructionsFor = (action: ImageAction): string =>
  action === "edit"
    ? "You are an image editing dispatcher. Use the image_generation tool exactly once to edit the provided image(s) according to the user request. Do not write code or reply with text only."
    : "You are an image generation dispatcher. Use the image_generation tool exactly once to create the requested image. Do not write code or reply with text only."

const userTextFor = (action: ImageAction, prompt: string): string =>
  action === "edit" ? `Edit the provided image(s): ${prompt}` : `Generate this image: ${prompt}`

export const buildCodexRequest = (
  options: ImageOptions,
  action: ImageAction,
  imageDataUrls: string[],
  sessionId: string,
  imageModel: string = DEFAULT_OPENAI_MODEL,
  dispatcherModel: string = RESPONSE_MODEL,
): CodexRequest => {
  const content: CodexContentItem[] = [{ type: "input_text", text: userTextFor(action, options.prompt) }]
  for (const image_url of imageDataUrls) {
    content.push({ type: "input_image", image_url })
  }

  return {
    model: dispatcherModel,
    store: false,
    stream: true,
    instructions: instructionsFor(action),
    input: [{ role: "user", content }],
    tools: [
      {
        type: "image_generation",
        model: imageModel,
        moderation: "auto",
        output_compression: 100,
        output_format: options.outputFormat,
        quality: options.quality,
        size: options.size,
        background: options.background,
      },
    ],
    tool_choice: { type: "image_generation" },
    parallel_tool_calls: true,
    prompt_cache_key: sessionId,
  }
}

const dataPayload = (frame: string): string | undefined => {
  const payload = frame
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trimStart())
    .join("\n")
    .trim()
  if (!payload || payload === "[DONE]") return undefined
  return payload
}

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined

export const parseCodexImageResponse = (body: string): GeneratedImage => {
  const frames = body.replaceAll("\r\n", "\n").split("\n\n")
  const events: Record<string, unknown>[] = []

  for (const frame of frames) {
    const payload = dataPayload(frame)
    if (!payload) continue
    try {
      const parsed: unknown = JSON.parse(payload)
      const record = asRecord(parsed)
      if (record) events.push(record)
    } catch {
      // Keepalive or non-JSON heartbeat.
    }
  }

  // Preserve the upstream payload rather than replacing refusals, incomplete
  // responses, or tool failures with a guessed explanation.
  const fail = (message: string): never => {
    throw new Error(`${message}\n${body}`)
  }
  const failed = events.find((event) =>
    event.type === "error" || event.type === "response.failed" || event.type === "response.incomplete" ||
    asRecord(event.response)?.status === "failed" || asRecord(event.response)?.status === "incomplete",
  )
  if (failed) {
    fail("Codex image generation failed:")
  }

  const items = events.flatMap((event) => {
    if (event.type === "response.output_item.done") return [asRecord(event.item)]
    if (event.type !== "response.completed") return []
    const output = asRecord(event.response)?.output
    return Array.isArray(output) ? output.map(asRecord) : []
  }).filter((value) => value?.type === "image_generation_call")
  const item = items.find((value) => typeof value?.result === "string" && value.result.length > 0) ?? items[0]

  if (!item) {
    return fail("Codex returned no image generation result. Upstream response:")
  }

  const base64 = item.result
  if (typeof base64 !== "string" || base64.length === 0) {
    return fail("Codex returned an image without image data. Upstream response:")
  }

  const id = typeof item.id === "string" && item.id.length > 0 ? item.id : crypto.randomUUID()
  const revised =
    (typeof item.revised_prompt === "string" && item.revised_prompt) ||
    (typeof item.revisedPrompt === "string" && item.revisedPrompt) ||
    undefined

  return { id, base64, revisedPrompt: revised }
}

export const generateWithCodex = async (
  auth: CodexAuth,
  request: CodexRequest,
  sessionId: string,
): Promise<GeneratedImage> => {
  const response = await fetch(CODEX_RESPONSES_URL, {
    method: "POST",
    headers: {
      authorization: `Bearer ${auth.access}`,
      "chatgpt-account-id": auth.accountId,
      originator: ORIGINATOR,
      "openai-beta": "responses=experimental",
      accept: "text/event-stream",
      "content-type": "application/json",
      session_id: sessionId,
      "x-client-request-id": sessionId,
      "user-agent": ORIGINATOR,
    },
    body: JSON.stringify(request),
  })

  const body = await response.text()
  if (!response.ok) {
    throw new CodexHttpError(response.status, body)
  }

  return parseCodexImageResponse(body)
}

export class CodexHttpError extends Error {
  constructor(readonly status: number, readonly body: string) {
    super(`Codex image request failed (${status}): ${body}`)
  }
}

// Tries the account's accessible dispatcher models, best first, moving on only
// when the server says a model is not available to this account.
export const generateWithDispatcher = async (
  auth: CodexAuth,
  selector: DispatcherSelector,
  build: (dispatcherModel: string) => CodexRequest,
  sessionId: string,
  send: typeof generateWithCodex = generateWithCodex,
): Promise<GeneratedImage & { dispatcherModel: string }> => {
  const candidates = await selector.candidates(auth)
  if (candidates.length === 0) {
    throw new Error(
      "No Codex dispatcher model is available to this ChatGPT account. Set the plugin option \"openaiDispatcherModel\" to a model your plan supports.",
    )
  }
  const refused: string[] = []
  for (const model of candidates) {
    try {
      const image = await send(auth, build(model), sessionId)
      return { ...image, dispatcherModel: model }
    } catch (error) {
      if (error instanceof CodexHttpError && isImageToolUnavailableError(error.status, error.body)) {
        throw new Error(
          "Image generation is not available to this ChatGPT account through Codex (the image_generation tool was " +
            "removed from the request). This happens on plans without Codex image generation, such as ChatGPT Free. " +
            "Upgrade the ChatGPT plan, or use the xAI connector (fallbackConnector: \"xai\").\n" + error.body,
        )
      }
      if (!(error instanceof CodexHttpError) || !isModelUnavailableError(error.status, error.body)) throw error
      selector.reject(auth, model)
      refused.push(model)
    }
  }
  throw new Error(
    `None of the Codex dispatcher models are available to this ChatGPT account (tried: ${refused.join(", ")}). ` +
      `Set the plugin option "openaiDispatcherModel" to a model your plan supports.`,
  )
}
