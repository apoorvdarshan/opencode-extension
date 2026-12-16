# Image settings and troubleshooting

[Back to the quick start](../README.md) · [Example configuration](../opencode.example.jsonc)

## Provider routing

Edit the existing entry in `plugins` in your global `~/.config/opencode/opencode.json` or project `opencode.jsonc`. Keep credentials in `/connect`. For example, this npm configuration uses the current chat provider for images when possible, and OpenAI otherwise:

```json
{
  "plugins": [
    {
      "package": "@apoorvdarshan/opencode-image-gen",
      "options": { "fallbackConnector": "openai" }
    }
  ]
}
```

| Option | What it does |
| --- | --- |
| `primaryConnector` | Always start with `openai`, `xai`, or `google`, regardless of the chat model. Requires the GitHub version after npm 0.2.0. |
| `fallbackConnector` | Check this connection if the first is unavailable. Omit it or set it to `false` to disable fallback. |
| `openaiModel`, `xaiModel`, `googleModel` | Pin a provider’s image model for both generation and editing. Use an exact ID from `list_image_models`. |
| `openaiDispatcherModel` | Pin the Codex chat model that calls the image tool for ChatGPT OAuth. Usually best left unset. |

OpenCode shows the settings for the selected provider. Credentials are checked again when the tool runs. If the connection disappears between those checks, retry in a new message. A provider error, exhausted quota, or invalid setting won’t trigger a change of provider.

### Model selection

Starting with 0.2.0, `list_image_models` takes a `connector` and returns the default, selectable IDs, and their settings. You can list any connected provider. For an image request, choose a model from the active provider.

Selection order: **one-time `model` → configured pin → automatic selection**. For example, add `"xaiModel": "grok-imagine-image-2.0"` to `options` to keep using that model. Delete the setting to return to automatic selection.

- Automatic selection compares numeric versions within supported stable families. On the GitHub version, ties favor variants such as Sunburst or Pro. This is a naming heuristic, not a quality benchmark.
- The plugin filters entries marked hidden, retired, or deprecated. Editing skips models that report zero reference inputs. Pins still undergo catalog checks.
- Catalogs are fetched for listing or image requests and cached for an hour per credential or account. Ordinary chat doesn’t fetch a catalog. A new model family or request format may require a plugin update.
- Check `reported` to see which settings came from the provider. Other values are plugin defaults. The next chat turn uses cached choices; the selected model’s limits are checked before upload.

When discovery can’t find a compatible model, the bundled starting points are `gpt-image-2.6-sunburst`, `grok-imagine-image-2.0`, and `gemini-3.1-flash-image`. Result metadata identifies the model used, the connector, and the billing mode (`subscription` or `api`).

## Tool inputs

OpenCode calls `generate_image`, `edit_image`, and `list_image_models` directly. In ordinary chat, describe the image and where to save it. If you write agent instructions, use the direct tools outside Code Mode’s `execute`.

| Field | How to use it |
| --- | --- |
| `connector` | Fixed for generation and editing by the current request’s tool schema. |
| `prompt` | Describe the new image or the changes to make. |
| `directory` | Destination inside the session working directory. Use `.` for the root. |
| `file_name` | Filename only. The extension must match `output_format`. |
| `images` | Required for edits only. Supply local reference paths inside the session directory. |
| `model` | Optional exact model ID for this call. |
| `output_format` | `png` (default), `jpeg`, or `webp`. |

References can be up to 50 MiB each. The default limit is five, with a local ceiling of 16 when the model reports a higher limit. PNG, JPEG, and WebP work across providers. Absolute paths must stay inside the session directory. Use a local image editor for exact cropping, resizing, or compression.

### Size and quality

These are bundled choices. Ask for the model list to check current limits.

| Setting | GPT Image | Grok Imagine | Gemini |
| --- | --- | --- | --- |
| `size` | `auto`, `1024x1024`, `1536x1024`, `1024x1536` | Shape only | Shape only |
| `aspect_ratio` | Use `size` | e.g. `1:1`, `16:9`, `9:16`, `21:9` | e.g. `1:1`, `16:9`, `9:16`, `21:9` |
| `resolution` | Use `size` | `1k`, `2k` | `1k`, `2k`, `4k` on supported models |
| `quality` | `auto`, `low`, `medium`, `high` | `auto`, `low`, `medium` | Omit |
| `background` | `auto`, `opaque`, `transparent` where supported | Omit | Omit |

On Grok and Gemini, the three explicit sizes map to `1:1`, `3:2`, and `2:3`. Choose either a size or an aspect ratio. The provider determines the exact dimensions. Sharp converts the output format locally if needed.

For example, an edit in a Grok session could use:

```json
{
  "connector": "xai",
  "images": ["sunset.png"],
  "prompt": "Keep the lighthouse and make it a moonlit night.",
  "aspect_ratio": "16:9",
  "resolution": "2k",
  "quality": "medium",
  "directory": "art",
  "file_name": "night.png"
}
```

## Provider notes

**ChatGPT OAuth.** The plugin asks a Codex chat model (the dispatcher) to call `image_generation`. The Codex catalog sometimes lists only chat models, so the image model may come from the bundled defaults. The dispatcher follows account priority and can try another dispatcher if the account lacks access to the first. Pinning `openaiDispatcherModel` disables dispatcher retries. Changing it cannot unlock image generation on an ineligible plan. Pixel-precise mask editing isn’t supported over OAuth.

**OpenAI API key.** Requests go directly to the Images API and are billed to your API account. The dispatcher setting has no effect. Access can differ from ChatGPT even for the same model ID. See OpenAI’s [terms](https://openai.com/policies/row-terms-of-use/) and [usage policies](https://openai.com/policies/usage-policies/).

**Grok Imagine.** Both SuperGrok OAuth and xAI keys use the xAI Images API. When editing without an explicit ratio, the service uses the first reference’s shape by default. See [generation](https://docs.x.ai/developers/model-capabilities/images/generation), [editing](https://docs.x.ai/developers/model-capabilities/images/editing), and [pricing](https://docs.x.ai/developers/pricing).

**Gemini.** The Google connection takes precedence over `GEMINI_API_KEY` or `GOOGLE_API_KEY` in the OpenCode service environment. The key travels in the `x-goog-api-key` header. Discovery looks for image models supporting `generateContent`. In automatic mode a 404 can try other discovered models and bundled alternatives. An explicit model stays fixed. See [image generation](https://ai.google.dev/gemini-api/docs/image-generation) and [pricing](https://ai.google.dev/gemini-api/docs/pricing).

## Reporting a failure

Provider errors can include the full response body. Remove sensitive information before sharing logs. Include the connector, model, authentication method, and error code. Never include tokens, keys, or private reference images. For security issues, follow the [security policy](../SECURITY.md).
