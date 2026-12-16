import type { Limits } from "./capabilities.ts"
import { mimeFromBytes } from "./paths.ts"
import type { GeneratedImage, ImageAction, ImageOptions } from "./types.ts"

// Official OpenAI Images API, used when the OpenAI connection is an API key.
export const OPENAI_IMAGES_URL = "https://api.openai.com/v1/images"

const extensionFor = (mime: string): string =>
  mime === "image/jpeg" ? "jpg" : mime === "image/webp" ? "webp" : "png"

// Returns the JSON body for generations, or multipart form data for edits.
export const buildOpenAIApiRequest = (
  options: ImageOptions,
  action: ImageAction,
  imageDataUrls: string[],
  model: string,
  limits?: Limits,
): { url: string; body: string | FormData } => {
  const fields: Record<string, string> = {
    model,
    prompt: options.prompt,
    n: "1",
    size: options.size,
    quality: options.quality,
    background: options.background,
    output_format: options.outputFormat,
  }
  if (action === "generate") {
    if (imageDataUrls.length) throw new Error("OpenAI image generation does not accept reference images.")
    return {
      url: `${OPENAI_IMAGES_URL}/generations`,
      body: JSON.stringify({ ...fields, n: 1 }),
    }
  }
  if (imageDataUrls.length < 1 || imageDataUrls.length > (limits?.maxReferences ?? 5)) {
    throw new Error("OpenAI image editing requires one to five reference images.")
  }
  const form = new FormData()
  for (const [name, value] of Object.entries(fields)) form.append(name, value)
  imageDataUrls.forEach((url, index) => {
    const match = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/.exec(url)
    if (!match) throw new Error("OpenAI reference images must be PNG, JPEG, or WebP.")
    const bytes = Buffer.from(match[2]!, "base64")
    form.append("image[]", new Blob([bytes], { type: match[1]! }), `image-${index + 1}.${extensionFor(match[1]!)}`)
  })
  return { url: `${OPENAI_IMAGES_URL}/edits`, body: form }
}

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined

export const parseOpenAIApiResponse = (value: unknown, requestId: string): GeneratedImage => {
  const data = asRecord(value)?.data
  const image = Array.isArray(data) ? asRecord(data[0]) : undefined
  const base64 = image?.b64_json
  if (typeof base64 !== "string" || !base64.length || base64.length % 4 !== 0 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    throw new Error("OpenAI returned no valid base64 image data.")
  }
  mimeFromBytes(Buffer.from(base64, "base64"))
  return {
    id: requestId,
    base64,
    ...(typeof image?.revised_prompt === "string" ? { revisedPrompt: image.revised_prompt } : {}),
  }
}

export const generateWithOpenAIApi = async (
  key: string,
  request: { url: string; body: string | FormData },
  requestId: string,
  fetcher: (input: string, init?: RequestInit) => Promise<Response> = (input, init) => fetch(input, init),
): Promise<GeneratedImage> => {
  const response = await fetcher(request.url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${key}`,
      accept: "application/json",
      // FormData sets its own multipart boundary.
      ...(typeof request.body === "string" ? { "content-type": "application/json" } : {}),
    },
    body: request.body,
  })
  if (!response.ok) {
    throw new Error(`OpenAI image request failed (${response.status}): ${await response.text()}`)
  }
  let value: unknown
  try {
    value = await response.json()
  } catch {
    throw new Error("OpenAI returned an invalid JSON response.")
  }
  return parseOpenAIApiResponse(value, requestId)
}
