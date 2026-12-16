import type { ConnectorId } from "./config.ts"
import { imageInputForConnector } from "./schema.ts"
import type { ImageOptions } from "./types.ts"

export type Row = Record<string, unknown>
export const object = (v: unknown): Row =>
  v && typeof v === "object" && !Array.isArray(v) ? v as Row : {}

export function retired(row: Row): boolean {
  return row.deprecated === true || row.deprecated === "true" || row.deprecated_at != null || row.deprecatedAt != null || row.is_deprecated === true || row.isDeprecated === true ||
    row.hidden === true || row.supported_in_api === false ||
    ["hide", "hidden", "none"].includes(String(row.visibility)) ||
    [row.status, row.lifecycle, row.state, row.lifecycleState].some(value =>
      /^(deprecated|retired|disabled|discontinued|sunset|decommissioned)$/i.test(String(value)))
}

// Only accept fields with a known wire representation. Never forward raw catalog data.
const formats = {
  resolution: /^[1-9]\d?k$/,
  aspect_ratio: /^\d{1,3}(\.\d+)?:\d{1,3}(\.\d+)?$/,
  quality: /^[a-z][a-z0-9_-]{0,31}$/,
  size: /^\d{2,5}x\d{2,5}$/,
  background: /^(opaque|transparent)$/,
  output_format: /^(png|webp|jpeg)$/,
}
type Field = keyof typeof formats
export type Limits = Partial<Record<Field, string[]>> & { maxReferences?: number }
export interface ImageModel { id: string; limits: Limits; retired: boolean }

export function readModel(id: string, row: Row): ImageModel {
  const caps = object(row.capabilities)
  const fields = { ...row, ...caps, ...object(caps.image), ...object(row.image_generation),
    ...object(row.imageGeneration), ...object(object(row.parameters).properties) }
  const limits: Limits = {}
  for (const field of Object.keys(formats) as Field[]) {
    const plural = field === "quality" ? "qualities" : field + "s"
    const camel = plural.replace(/_([a-z])/g, (_, c) => c.toUpperCase())
    const values = fields["supported_" + plural] ?? fields["supported" + camel[0].toUpperCase() + camel.slice(1)]
      ?? fields[plural] ?? fields[camel] ?? object(fields[field]).enum ?? fields[field]
    if (!Array.isArray(values)) continue
    const valid = values.filter((v): v is string => typeof v === "string")
      .map(v => v.toLowerCase()).filter(v => v === "auto" || formats[field].test(v))
    if (valid.length) limits[field] = [...new Set(valid)].slice(0, 64)
  }
  const max = fields.max_reference_images ?? fields.maxReferenceImages ?? fields.max_input_images ??
    fields.maxInputImages ?? object(fields.images).maxItems
  if (typeof max === "number" && Number.isInteger(max) && max >= 0) limits.maxReferences = Math.min(max, 16)
  return { id, limits, retired: retired(row) }
}

export function describe(provider: ConnectorId, model: ImageModel) {
  const props = imageInputForConnector("generate", provider).properties as Record<string, { enum?: readonly string[] }>
  const options: Limits = { maxReferences: model.limits.maxReferences ?? 5 }
  const reported = model.limits.maxReferences === undefined ? [] : ["maxReferences"]
  for (const key of Object.keys(formats) as Field[]) {
    const defaults = props[key]?.enum
    if (!defaults) continue
    const values = model.limits[key]
    const local = provider !== "openai" && (key === "size" || key === "output_format")
    if (values && !local) {
      options[key] = values
      reported.push(key)
    } else {
      options[key] = [...defaults]
    }
  }
  if (provider === "google" && /^gemini-[12][.-]/.test(model.id) && !model.limits.resolution) options.resolution = ["1k"]
  return { model: model.id, options, reported }
}

export function validateModel(provider: ConnectorId, model: ImageModel, options: ImageOptions, count: number) {
  const limits = describe(provider, model).options
  if (count > limits.maxReferences!) throw new Error(`${model.id} accepts at most ${limits.maxReferences} reference images.`)
  const ratio = provider === "openai" ? undefined : options.aspectRatio ??
    ({ "1024x1024": "1:1", "1536x1024": "3:2", "1024x1536": "2:3" } as Record<string, string>)[options.size]
  const values = { resolution: options.resolution, aspect_ratio: ratio, quality: options.quality,
    size: options.size, background: options.background, output_format: options.outputFormat }
  for (const key of Object.keys(values) as Field[]) {
    const value = values[key]
    if (value && !(value === "auto" && key !== "resolution") && !limits[key]?.includes(value)) {
      throw new Error(`${model.id} does not support ${key}=${value}. See list_image_models.`)
    }
  }
  return limits
}
