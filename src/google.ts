import type { Limits } from "./capabilities.ts"
import sharp from "sharp"
import { mimeFromBytes } from "./paths.ts"
import { GOOGLE_ASPECT_RATIOS, type GeneratedImage, type ImageAction, type ImageFormat, type ImageOptions } from "./types.ts"

export const GOOGLE_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models"
// Nano Banana 2: balanced default.
export const DEFAULT_GOOGLE_MODEL = "gemini-3.1-flash-image"
// Tried in order after the default when Google reports a model as not found.
// A model chosen with googleModel is used as-is, without falling back.
export const GOOGLE_FALLBACK_MODELS = ["gemini-3.1-flash-image", "gemini-2.5-flash-image", "gemini-3-pro-image"]


interface GooglePart {
  text?: string
  inlineData?: { mimeType: string; data: string }
}

export interface GoogleRequest {
  contents: Array<{ role: "user"; parts: GooglePart[] }>
  generationConfig: {
    responseModalities: ["TEXT", "IMAGE"]
    imageConfig: { aspectRatio?: string; imageSize?: string }
  }
}

export const buildGoogleRequest = (
  options: ImageOptions,
  action: ImageAction,
  imageDataUrls: string[],
  model: string,
  limits?: Limits,
): GoogleRequest => {
  if (options.quality !== "auto") throw new Error("Google image models support quality auto only.")
  if (options.background !== "auto") throw new Error("Google image models support background auto only.")
  if (options.aspectRatio !== undefined && options.size !== "auto") {
    throw new Error("aspect_ratio cannot be combined with an explicit size.")
  }
  if (options.aspectRatio !== undefined && options.aspectRatio !== "auto" &&
      !(limits?.aspect_ratio ?? GOOGLE_ASPECT_RATIOS as readonly string[]).includes(options.aspectRatio)) {
    throw new Error(`Google image models support aspect ratios: ${GOOGLE_ASPECT_RATIOS.join(", ")}.`)
  }
  if (action === "edit" && (imageDataUrls.length < 1 || imageDataUrls.length > (limits?.maxReferences ?? 5))) {
    throw new Error("Google image editing requires one to five reference images.")
  }
  if (action === "generate" && imageDataUrls.length) {
    throw new Error("Google image generation does not accept reference images.")
  }
  // Older (2.5) image models do not accept a resolution tier.
  if (options.resolution !== undefined && options.resolution !== "1k" && !limits?.resolution?.includes(options.resolution) && /^gemini-[12](?:[.-]|$)/.test(model)) {
    throw new Error(`${model} does not support 2k or 4k resolution. Use a Gemini 3 or newer image model.`)
  }

  const parts: GooglePart[] = [{
    text: action === "edit" ? `Edit the provided image(s): ${options.prompt}` : options.prompt,
  }]
  for (const url of imageDataUrls) {
    const match = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/.exec(url)
    if (!match) throw new Error("Google reference images must be PNG, JPEG, or WebP.")
    parts.push({ inlineData: { mimeType: match[1]!, data: match[2]! } })
  }

  const ratios: Record<string, string> = { "1024x1024": "1:1", "1536x1024": "3:2", "1024x1536": "2:3" } as const
  const aspectRatio = options.aspectRatio && options.aspectRatio !== "auto"
    ? options.aspectRatio
    : options.size === "auto" ? undefined : ratios[options.size]
  const imageSize = options.resolution === undefined
    ? undefined
    : options.resolution.toUpperCase()

  return {
    contents: [{ role: "user", parts }],
    generationConfig: {
      responseModalities: ["TEXT", "IMAGE"],
      imageConfig: {
        ...(aspectRatio === undefined ? {} : { aspectRatio }),
        ...(imageSize === undefined ? {} : { imageSize }),
      },
    },
  }
}

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined

export const parseGoogleImageResponse = async (
  value: unknown,
  format: ImageFormat,
  requestId: string,
): Promise<GeneratedImage> => {
  const candidate = Array.isArray(asRecord(value)?.candidates)
    ? asRecord((asRecord(value)!.candidates as unknown[])[0])
    : undefined
  const parts = asRecord(candidate?.content)?.parts
  let base64: string | undefined
  let text = ""
  for (const part of Array.isArray(parts) ? parts : []) {
    const record = asRecord(part)
    const inline = asRecord(record?.inlineData ?? record?.inline_data)
    if (typeof inline?.data === "string" && inline.data.length) base64 = inline.data
    if (typeof record?.text === "string") text += record.text
  }
  if (!base64) {
    const reason = typeof candidate?.finishReason === "string" ? ` (finishReason: ${candidate.finishReason})` : ""
    const blocked = asRecord(asRecord(value)?.promptFeedback)?.blockReason
    throw new Error(
      `Google returned no image${reason}${typeof blocked === "string" ? ` (blockReason: ${blocked})` : ""}.` +
        (text ? ` Model reply: ${text.trim()}` : ""),
    )
  }
  if (base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    throw new Error("Google returned no valid base64 image data.")
  }
  const bytes = Buffer.from(base64, "base64")
  mimeFromBytes(bytes)
  const metadata = await sharp(bytes).metadata()
  const output = metadata.format === format ? bytes : await sharp(bytes).toFormat(format).toBuffer()
  return {
    id: requestId,
    base64: output.toString("base64"),
    format,
    ...(text.trim() ? { revisedPrompt: text.trim() } : {}),
  }
}

export class GoogleHttpError extends Error {
  constructor(readonly status: number, readonly body: string) {
    super(`Google image request failed (${status}): ${body}`)
  }
}

export const googleModelCandidates = (pinned: string | undefined): string[] =>
  pinned ? [pinned] : [...new Set([DEFAULT_GOOGLE_MODEL, ...GOOGLE_FALLBACK_MODELS])]

export const generateWithGoogle = async (
  key: string,
  models: string[],
  build: (model: string) => GoogleRequest,
  format: ImageFormat,
  requestId: string,
  fetcher: (input: string, init?: RequestInit) => Promise<Response> = (input, init) => fetch(input, init),
): Promise<GeneratedImage & { model: string }> => {
  const missing: string[] = []
  for (const model of models) {
    // The key goes in a header, never in the URL.
    const response = await fetcher(`${GOOGLE_API_BASE}/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": key, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(build(model)),
    })
    if (response.status === 404 && models.length > 1) {
      missing.push(model)
      continue
    }
    if (!response.ok) throw new GoogleHttpError(response.status, await response.text())
    let value: unknown
    try {
      value = await response.json()
    } catch {
      throw new Error("Google returned an invalid JSON response.")
    }
    return { ...(await parseGoogleImageResponse(value, format, requestId)), model }
  }
  throw new Error(`None of the Google image models are available to this API key (tried: ${missing.join(", ")}).`)
}
