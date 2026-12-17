import { describe, readModel, type ImageModel, type Row } from "./capabilities.ts"
import { createHash } from "node:crypto"
import type { ConnectorId } from "./config.ts"
import { GOOGLE_API_BASE } from "./google.ts"

const endpoints = {
  openai: "https://api.openai.com/v1/models",
  xai: "https://api.x.ai/v1/models",
  google: GOOGLE_API_BASE,
}

// Only select stable image families compatible with the existing request builders.
const families = {
  openai: /^gpt-image-(\d+(?:\.\d+)*)(?:-sunburst|-flare|-mini)?$/,
  xai: /^grok-imagine-image(?:-(\d+(?:\.\d+)*))?$/,
  google: /^gemini-(\d+(?:\.\d+)*)-(?:flash(?:-lite)?|pro)-image$/,
}

export function rankImages(provider: ConnectorId, ids: string[], preferred: string): string[] {
  const version = (id: string) => families[provider].exec(id)?.[1] ?? "0"
  // Catalogs do not expose a quality score. Break version ties by variant.
  const quality = (id: string) => {
    if (id.endsWith("-sunburst") || id.endsWith("-pro-image")) return 2
    if (/-(flare|mini|lite-image)$/.test(id)) return 0
    return 1
  }
  return [...new Set(ids)].filter(id => families[provider].test(id)).sort((a, b) =>
    version(b).localeCompare(version(a), "en", { numeric: true }) ||
    quality(b) - quality(a) ||
    Number(b === preferred) - Number(a === preferred) ||
    a.localeCompare(b))
}

const cache = new Map<string, { expires: number; ids: Promise<ImageModel[]> }>()

async function listImages(provider: ConnectorId, credential: string): Promise<ImageModel[]> {
  const url = new URL(endpoints[provider])
  const headers = new Headers()
  if (provider === "google") {
    headers.set("x-goog-api-key", credential)
    url.searchParams.set("pageSize", "1000")
  } else {
    headers.set("authorization", `Bearer ${credential}`)
  }
  const signal = AbortSignal.timeout(4000)
  const ids: ImageModel[] = []
  for (let page = 0; page < 10; page++) {
    const response = await fetch(url.href, { headers, signal, redirect: "error" })
    if (!response.ok) throw new Error(`Catalog HTTP ${response.status}`)
    const body = await response.json() as {
      data?: Row[]
      models?: (Row & { name?: string; supportedGenerationMethods?: string[] })[]
      nextPageToken?: string
    }
    if (provider !== "google") {
      for (const row of body.data ?? []) if (typeof row?.id === "string") ids.push(readModel(row.id, row))
      break
    }
    for (const row of body.models ?? []) {
      if (typeof row?.name !== "string") continue
      const model = readModel(row.name.replace(/^models\//, ""), row)
      if (row.supportedGenerationMethods && !row.supportedGenerationMethods.includes("generateContent")) model.retired = true
      if (!row.supportedGenerationMethods && !model.retired) continue
      ids.push(model)
    }
    if (!body.nextPageToken) break
    url.searchParams.set("pageToken", body.nextPageToken)
  }
  return ids
}

// Share in-flight reads without keeping raw credentials as cache keys.
export function imageCatalog(provider: ConnectorId, credential: string, cachedOnly = false): Promise<ImageModel[]> {
  const key = provider + ":" + createHash("sha256").update(credential).digest("hex")
  const now = Date.now()
  for (const [k, entry] of cache) if (entry.expires <= now) cache.delete(k)
  const cached = cache.get(key)
  if (cached) return cached.ids
  if (cachedOnly) return Promise.resolve([])
  const ids = listImages(provider, credential).catch(() => {
    // A denied or unavailable catalog must not prevent image generation.
    cache.delete(key)
    return []
  })
  cache.set(key, { ids, expires: now + 3_600_000 })
  return ids
}

export function modelSelection(provider: ConnectorId, rows: ImageModel[], defaults: string[], pin?: string) {
  const blocked = new Set(rows.filter(row => row.retired).map(row => row.id))
  const available = rankImages(provider, rows.map(row => row.id), defaults[0]).filter(id => !blocked.has(id))
  const ids = [...new Set([...(pin ? [pin] : []), ...(available.length ? available : defaults)])]
    .filter(id => !blocked.has(id))
  const entry = (id: string) => rows.find(row => row.id === id) ?? readModel(id, {})
  return {
    default: pin ? (blocked.has(pin) ? null : pin) : ids[0] ?? null,
    models: ids.map(id => ({ ...describe(provider, entry(id)), source: available.includes(id) ? "catalog" : id === pin ? "pin" : "fallback" })),
    select(requested?: string, editing = false) {
      const selected = requested ?? pin
      if (selected && !ids.includes(selected)) throw new Error(`Unavailable or retired image model: ${selected}. Use list_image_models.`)
      if (selected) return [entry(selected)]
      const candidates = [...new Set([...ids, ...defaults])].filter(id => !blocked.has(id)).map(entry)
        .filter(model => !editing || model.limits.maxReferences !== 0)
      if (!candidates.length || !ids.some(id => candidates.some(model => model.id === id))) {
        throw new Error("No active image models available for this action.")
      }
      return candidates
    },
  }
}
