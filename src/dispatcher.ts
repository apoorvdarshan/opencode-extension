import { object, readModel, retired, type ImageModel } from "./capabilities.ts"
import type { CodexAuth } from "./types.ts"

// Lists the Codex models the signed-in ChatGPT account can use. The catalog
// depends on the plan (Free, Plus, Pro, Business, ...), so a hardcoded
// dispatcher can be rejected with model_not_in_accessible_catalog.
export const CODEX_MODELS_URL = "https://chatgpt.com/backend-api/codex/models"
// The server hides models that need a newer client than the one reported.
export const CODEX_CLIENT_VERSION = "99.0.0"
// Used when discovery is unavailable, and as the last automatic candidate.
export const DEFAULT_DISPATCHER_MODEL = "gpt-6.1-sol"

const CACHE_MS = 60 * 60 * 1000

interface CatalogEntry {
  slug: string
  priority: number
}

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined

// Returns accessible model slugs, best first. The server orders its catalog
// with `priority` (lowest = recommended default); hidden models are skipped.
export const parseModelCatalog = (body: unknown): string[] => {
  const root = asRecord(body)
  const list = Array.isArray(root?.models) ? root.models : Array.isArray(root?.data) ? root.data : []
  const entries: CatalogEntry[] = []
  list.forEach((value, index) => {
    const model = asRecord(value)
    const slug = typeof model?.slug === "string" ? model.slug : typeof model?.id === "string" ? model.id : undefined
    if (!slug || !slug.trim()) return
    if (model?.visibility === "hide" || model?.visibility === "none") return
    if (retired(model ?? {})) return
    const priority = typeof model?.priority === "number" ? model.priority : Number.MAX_SAFE_INTEGER - list.length + index
    entries.push({ slug, priority })
  })
  entries.sort((a, b) => a.priority - b.priority)
  return [...new Set(entries.map((entry) => entry.slug))]
}

export const isModelUnavailableError = (status: number, body: string): boolean =>
  (status === 400 || status === 403 || status === 404) &&
  /model_not_found|model_not_in_accessible_catalog|model is not supported/i.test(body)

// The server drops tools the account's plan cannot use, then rejects the
// forced tool_choice. Every dispatcher fails the same way, so don't retry.
export const isImageToolUnavailableError = (status: number, body: string): boolean =>
  status === 400 && /Tool choice 'image_generation' not found/i.test(body)

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

interface CacheEntry {
  models: string[]
  images: ImageModel[]
  expires: number
}

export class DispatcherSelector {
  private cache = new Map<string, CacheEntry>()
  private rejected = new Map<string, Set<string>>()

  constructor(
    private readonly pinned?: string,
    private readonly fetcher: Fetch = (input, init) => fetch(input, init),
    private readonly now: () => number = Date.now,
  ) {}

  // Ordered candidates for this account. A pinned model is used as-is.
  async candidates(auth: CodexAuth): Promise<string[]> {
    if (this.pinned) return [this.pinned]
    const rejected = this.rejected.get(auth.accountId) ?? new Set<string>()
    const discovered = (await this.catalog(auth)).models.filter(id => !id.startsWith("gpt-image-"))
    const ordered = [...discovered, ...(discovered.length ? [] : [DEFAULT_DISPATCHER_MODEL])]
    return ordered.filter((model) => !rejected.has(model))
  }

  // Remember a model the server refused, so later calls skip it.
  reject(auth: CodexAuth, model: string): void {
    if (this.pinned) return
    const set = this.rejected.get(auth.accountId) ?? new Set<string>()
    set.add(model)
    this.rejected.set(auth.accountId, set)
  }

  async catalog(auth: CodexAuth, cachedOnly = false): Promise<CacheEntry> {
    const cached = this.cache.get(auth.accountId)
    if (cached && cached.expires > this.now()) return cached
    if (cachedOnly) return { models: [], images: [], expires: 0 }
    let models: string[] = []
    const images: ImageModel[] = []
    try {
      const url = `${CODEX_MODELS_URL}?client_version=${encodeURIComponent(CODEX_CLIENT_VERSION)}`
      const response = await this.fetcher(url, {
        signal: AbortSignal.timeout(4000),
        redirect: "error",
        headers: {
          authorization: `Bearer ${auth.access}`,
          "chatgpt-account-id": auth.accountId,
          accept: "application/json",
        },
      })
      if (response.ok) {
        const body = object(await response.json())
        models = parseModelCatalog(body)
        for (const rows of [body.models, body.data, body.image_models]) {
          if (!Array.isArray(rows)) continue
          for (const entry of rows) {
            const row = object(entry)
            const id = typeof entry === "string" ? entry : row.slug ?? row.id
            if (typeof id === "string" && id.startsWith("gpt-image-")) images.push(readModel(id, row))
          }
        }
      }
    } catch {
      // Discovery is best effort; fall back to the default dispatcher.
    }
    // Both image and dispatcher selection read this catalog during a single request.
    // Briefly reuse an empty result to avoid a second timeout on the same call.
    const result = { models, images, expires: this.now() + (models.length || images.length ? CACHE_MS : 5000) }
    this.cache.set(auth.accountId, result)
    return result
  }
}
