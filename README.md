# OpenCode Extension

Keep thread titles current, generate and edit images in a chat, and keep working when a model hits a limit. One [OpenCode V2](https://opencode.ai/docs/plugins) package includes all three features.

```sh
opencode plugin add @apoorvdarshan/opencode-extension
```

Already using Image Gen or Fallback Chains? [Migrate your existing settings](#migration) before enabling the new package.

| Feature | What it does | Default |
| --- | --- | --- |
| [**Image Gen**](#image-gen) | Create and edit images with ChatGPT, Grok or Gemini. | On |
| [**Fallback Chains**](#fallback-chains) | Retry a failed request on the next model you choose, in the same session. | Off until you configure a chain |
| [**Auto Titles**](#auto-titles) | Rename a thread when its main goal changes. | On for new threads on `main` |

## Auto Titles

**Available from source on `main`.** The published `1.0.0` package includes Image Gen and Fallback Chains. To try Auto Titles before the next release, clone this repository, run `bun install --frozen-lockfile` in its root and use the absolute directory as your existing plugin entry’s `package` value.

When “Build a chess game” turns into “Draft the privacy policy,” the title can follow. After a successful reply, a local check looks for a change in the user’s request. Only likely changes go to the model, which can keep the current title. Short confirmations and idle threads need no extra model calls. The local check can miss subtle changes.

- **Rename** the thread yourself to pause updates. **Regenerate title** opts it back in, even for an older thread.
- **Older threads** stay as they are when you resume them. In Desktop’s command palette, choose **Refresh old titles** to review older threads in the current folder. They start unchecked because OpenCode can’t identify all handwritten titles. **Refresh and enable** requests one title per selection, then waits for future goal changes. Known paused threads stay out of the list.
- **Toggle auto-rename for this thread** keeps its current title. **Choose title model for this folder** sets a persistent override without switching your chat model. Reset it to follow the plugin configuration again. Enable the Desktop plugin’s `server-write` capability to use these commands.

Auto Titles uses the thread’s model by default, including after a fallback. Title requests can use provider quota. They include the current title and short excerpts of recent requests and the reply. A model override sends those excerpts to the provider you choose.

Optional settings inside `options`:

```json
{
  "autoTitles": {
    "enabled": true,
    "model": "session",
    "protectManualTitles": true
  }
}
```

Use a `provider/model` or `provider/model#variant` from `opencode models` instead of `session` to pin a title model. Set `enabled` to `false` to return to OpenCode’s own title handling. Setting `protectManualTitles` to `false` lets automatic changes continue after manual edits to enrolled threads. The Desktop controls use OpenCode’s experimental GUI API, tested against the 2.6.3 contract.

## Image Gen

Use `/connect` to sign in to an [eligible image provider](https://github.com/apoorvdarshan/opencode-extension/tree/main/plugins/image-gen#which-account-pays-for-the-image). Try “Draw a lighthouse at sunset and save it as sunset.png.” Then ask “Edit sunset.png to show the same scene at night.”

![Illustration of the two prompts, from sunset to a moonlit lighthouse](https://raw.githubusercontent.com/apoorvdarshan/opencode-extension/main/plugins/image-gen/docs/lighthouse.svg)

Edits send your reference image to the provider and save the result as a separate file. [Image settings and troubleshooting →](https://github.com/apoorvdarshan/opencode-extension/blob/main/plugins/image-gen/docs/reference.md)

## Fallback Chains

Run `opencode models` and pick the models you want to try in order. Replace the installed package’s entry in the `plugins` array with this object, using your own model IDs:

```json
{
  "package": "@apoorvdarshan/opencode-extension",
  "options": {
    "imageGen": { "enabled": true, "primaryConnector": "openai" },
    "fallbackChains": {
      "enabled": true,
      "chains": {
        "claude-agent": ["claude-agent/fable", "claude-agent/opus", "opencode-go/deepseek-*-flash#max"]
      }
    }
  }
}
```

![Example: Fable hits a limit, Opus is overloaded, and DeepSeek Flash answers](https://raw.githubusercontent.com/apoorvdarshan/opencode-extension/main/plugins/fallback-chains/docs/chain.svg)

The session stays on the model that took over. **Cross-provider retries send your request and context to the next provider.** Use a single provider to keep requests with one service. [Chain settings and error handling →](https://github.com/apoorvdarshan/opencode-extension/blob/main/plugins/fallback-chains/docs/reference.md)

## Migration

Replace the old npm, GitHub or local entries with **one** `@apoorvdarshan/opencode-extension` entry as shown above. Loading both versions can register duplicate tools or retries.

1. Move the `options` from `@apoorvdarshan/opencode-image-gen` into `options.imageGen`. To turn off images, use `"imageGen": { "enabled": false }`.
2. Move the `options` from `@apoorvdarshan/opencode-fallback-chains` into `options.fallbackChains`, keeping `chains`, `log` and `codexBarUsage` together. For images alone, omit `fallbackChains`.
3. Run `opencode plugin list` and check for `opencode-extension`. Set `enabled` to `false` inside any feature to pause it without losing settings. On `main`, also disable `autoTitles` if you want only the original feature.

The original packages remain available for existing installations. Future releases ship under the unified name. Older Image Gen Git installs at the repository root still accept flat image options.

## Development

Run checks from the repository root:

```sh
bun install --frozen-lockfile
bun install --cwd plugins/image-gen --frozen-lockfile
bun run test
bun run test:e2e
```

The fallback integration test uses an isolated OpenCode CLI and a local mock provider. The [release check](https://github.com/apoorvdarshan/opencode-extension/blob/main/docs/releasing.md) runs it against the packed extension.

[MIT license](LICENSE) · [Security](SECURITY.md) · [Image Gen credits](plugins/image-gen#about) · [Fallback Chains credits](plugins/fallback-chains#readme)
