# OpenCode Extension

Generate images from a chat or keep working when a model hits a limit. Each plugin runs independently in [OpenCode V2](https://opencode.ai/docs/plugins).

| Plugin | What it does | Quick start |
| --- | --- | --- |
| [**Image Gen**](plugins/image-gen) | Create and edit images with ChatGPT, Grok or Gemini. | [Connect an account](plugins/image-gen#make-your-first-image) |
| [**Fallback Chains**](plugins/fallback-chains) | Retry a failed request on the next model you choose, in the same session. | [Choose your models](plugins/fallback-chains#set-up-your-first-chain) |

## Image Gen

```sh
opencode plugin add @apoorvdarshan/opencode-image-gen
```

Use `/connect` to sign in to an [eligible image provider](plugins/image-gen#which-account-pays-for-the-image). Try “Draw a lighthouse at sunset and save it as sunset.png.” Then ask “Edit sunset.png to show the same scene at night.”

![Illustration of the two prompts, from sunset to a moonlit lighthouse](plugins/image-gen/docs/lighthouse.svg)

Edits send your reference image to the provider and save the result as a separate file. [Image settings and troubleshooting →](plugins/image-gen/docs/reference.md)

## Fallback Chains

Run `opencode models` and pick the models you want to try in order. Append an entry like this to the `plugins` array in your OpenCode config, replacing the example IDs with your own:

```json
{
  "package": "@apoorvdarshan/opencode-fallback-chains",
  "options": {
    "chains": {
      "claude-agent": ["claude-agent/fable", "claude-agent/opus", "opencode-go/deepseek-*-flash#max"]
    }
  }
}
```

![Example: Fable hits a limit, Opus is overloaded, and DeepSeek Flash answers](plugins/fallback-chains/docs/chain.svg)

The session stays on the model that took over. **Cross-provider retries send your request and context to the next provider.** Use a single provider to keep requests with one service. [Chain settings and error handling →](plugins/fallback-chains/docs/reference.md)

## Existing installations

Both npm names and plugin settings are unchanged. If you installed from GitHub, keep your options and use the corresponding `package` value:

```text
github:apoorvdarshan/opencode-extension#main::path:plugins/image-gen
github:apoorvdarshan/opencode-extension#main::path:plugins/fallback-chains
```

These entries follow `main`. The repository root still loads Image Gen for older Git installs. The [original Fallback Chains releases](https://github.com/apoorvdarshan/opencode-fallback-chains/releases) remain available in the archive.

## Development

Each folder under `plugins/` contains one package with its own configuration, tests and version. Run checks from the repository root:

```sh
(cd plugins/image-gen && bun install --frozen-lockfile && bun run check)
(cd plugins/fallback-chains && node --test test/unit.test.mjs && ./test/e2e.sh)
```

The fallback integration test uses an isolated OpenCode CLI and a local mock provider. See the [Image Gen development guide](plugins/image-gen/CONTRIBUTING.md) and the release guides for [Image Gen](plugins/image-gen/docs/releasing.md) and [Fallback Chains](plugins/fallback-chains/docs/releasing.md).

[MIT license](LICENSE) · [Security](SECURITY.md) · [Image Gen credits](plugins/image-gen#about) · [Fallback Chains credits](plugins/fallback-chains#readme)
