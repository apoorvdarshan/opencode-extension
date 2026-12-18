function featureOptions(name, value) {
  if (value === undefined) return {}
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      (value.enabled !== undefined && typeof value.enabled !== "boolean")) {
    throw new TypeError(`${name} must be an object with an optional boolean enabled flag`)
  }
  return value
}

export default {
  id: "opencode-extension",
  async setup(ctx) {
    const options = ctx.options ?? {}
    // Older Git installs at the repository root used flat Image Gen options.
    const image = options.imageGen === undefined ? options : featureOptions("imageGen", options.imageGen)
    const fallback = featureOptions("fallbackChains", options.fallbackChains)
    if (image.enabled !== false) {
      const { default: plugin } = await import("./plugins/image-gen/index.ts")
      await plugin.setup(ctx, image)
    }
    if (fallback.enabled !== false && (fallback.chains !== undefined || fallback.enabled)) {
      const { default: plugin } = await import("./plugins/fallback-chains/index.js")
      await plugin.setup(ctx, fallback)
    }
  },
}
