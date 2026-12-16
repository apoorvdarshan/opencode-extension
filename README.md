# OpenCode Image Gen

[![CI](https://github.com/apoorvdarshan/opencode-image-gen/actions/workflows/ci.yml/badge.svg)](https://github.com/apoorvdarshan/opencode-image-gen/actions/workflows/ci.yml)

Generate and edit images in OpenCode V2 with three connectors: **OpenAI** (GPT Image through an eligible **ChatGPT subscription**, no separate API key), **xAI** (**Grok Imagine** through a **SuperGrok subscription** or an xAI API key), and **Google** (**Gemini / Nano Banana** with a Gemini API key). Image model discovery runs automatically when generating or editing. Connectors reuse connections configured with `/connect`. The former [`opencode-gemini-imagegen-plugin`](https://github.com/apoorvdarshan/opencode-gemini-imagegen-plugin) is merged into the `google` connector. This is an MIT-licensed derivative of [Marcio Costa Silva’s `opencode-image-gen`](https://github.com/mcostasilva/opencode-image-gen).

| Connector | Fallback model | Authentication | Billing |
| --- | --- | --- | --- |
| `openai` | `gpt-image-2.6-sunburst` | ChatGPT/Codex OAuth or OpenAI API key | ChatGPT subscription, or API usage with a key |
| `xai` | `grok-imagine-image-2.0` | SuperGrok OAuth or xAI API key | Connected subscription or API credits, according to the credential type |
| `google` | `gemini-3.1-flash-image` (Nano Banana 2) | Gemini API key (`/connect` Google, or `GEMINI_API_KEY`) | Gemini API usage |

## Requirements

- OpenCode V2 (`opencode2`)
- At least one supported connection:
  - **OpenAI:** ChatGPT (Plus / Pro / Business) OAuth with a plan that includes Codex image generation; or an OpenAI platform API key with image-model access (billed per image through the official Images API).
  - **xAI:** a SuperGrok OAuth connection with Imagine access, or an API key with access to Grok Imagine and available API credits.
  - **Google:** a Gemini API key with image-model quota (from [Google AI Studio](https://aistudio.google.com/apikey)). Free-tier keys usually have no quota for image models.

The plugin uses the OpenCode SDK only for development-time types. Its runtime
entrypoint exports a plain plugin definition without importing SDK schemas or
Effect, avoiding initialization failures when the host's Effect version differs
from the development SDK (such as `Schema.isStartsWith is not a function`).

## Install from npm

Add the [npm package](https://www.npmjs.com/package/@apoorvdarshan/opencode-image-gen) to `plugins` in `~/.config/opencode/opencode.jsonc` or a project `opencode.jsonc`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "@apoorvdarshan/opencode-image-gen",
      "options": {
        "fallbackConnector": "openai",
      },
    },
  ],
}
```

If you already use the upstream plugin, replace its entry; both plugins register the same tool names. For the GitHub version, use `github:apoorvdarshan/opencode-image-gen` instead. Use only one installation. Set `experimental.image_generate` to `false` if the built-in tool is enabled.

For local development, clone the repository and point OpenCode at its absolute directory:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "/absolute/path/to/opencode-image-gen",
      "options": {
        "fallbackConnector": "openai",
      },
    },
  ],
}
```

If OpenAI is not connected yet:

```text
/connect
```

Choose OpenAI and sign in with ChatGPT.

## Connector selection

Set `primaryConnector` to choose an image provider independently of the chat model. The example uses GPT Image for generation and edits in every session, including Claude and Grok chats. If the OpenAI connection is unavailable, the plugin checks xAI. Both settings accept `openai`, `xai` or `google`. This option requires the GitHub version after npm 0.2.0.

```jsonc
{
  "plugins": [{
    "package": "github:apoorvdarshan/opencode-image-gen",
    "options": {
      "primaryConnector": "openai",
      "fallbackConnector": "xai"
    }
  }]
}
```

Omit `primaryConnector` to retain chat-based routing. Leave model IDs unset for automatic selection on either provider. To choose exact models, add e.g. `"openaiModel": "gpt-image-2.6-sunburst"` and `"xaiModel": "grok-imagine-image-2.0"` to the same options.

Omit `fallbackConnector` or set it to `false` to fail instead of falling back:

```jsonc
"options": { "fallbackConnector": false }
```

The OpenAI connector accepts either credential type from `/connect`. A ChatGPT OAuth login goes through the Codex backend and counts against your subscription. An OpenAI API key uses the official Images API (`https://api.openai.com/v1/images/generations` and `/edits`) with the same `openaiModel`, billed per image to the API account; `openaiDispatcherModel` only applies to OAuth.

### Automatic image model selection

On an image request the plugin reads the active provider's catalog and prefers the highest numeric version in a compatible stable family. Within a version it favors Sunburst or Pro over speed-focused variants. This is a naming heuristic; catalogs do not score output quality. It caches successful reads for an hour per account or credential. Ordinary chats do not fetch image catalogs. New model families or incompatible request formats may need plugin changes. Prices and capabilities can vary by model.

- OpenAI keys and xAI keys or SuperGrok OAuth use their respective `/v1/models` endpoints. ChatGPT OAuth uses only the Codex catalog. It may list only chat models, in which case the plugin uses the GPT Image fallback above.
- Google uses Gemini ListModels with an API key only. Only image models supporting `generateContent` are considered.
- To pin the default image model for a provider, set `openaiModel`, `xaiModel` or `googleModel` to an exact ID in plugin options. For example: `"xaiModel": "grok-imagine-image-2.0"`. Pins apply to both tools. Catalog checks still run for limits and deprecations. Discovery failure uses the table defaults; a listing does not guarantee generation or editing access. Result metadata reports the model actually used.

### Choose a GPT Image model

Omit `openaiModel` for discovery. To switch models for both `generate_image` and `edit_image`, add the model ID to this plugin's `options` in `opencode.json(c)`:

```jsonc
{
  "plugins": [
    {
      "package": "@apoorvdarshan/opencode-image-gen",
      "options": {
        "fallbackConnector": "openai",
        "openaiModel": "gpt-image-2.6-flare"
      }
    }
  ]
}
```

[Sunburst](https://developers.openai.com/api/docs/models/gpt-image-2.6-sunburst) is aimed at detailed compositions and edits; [Flare](https://developers.openai.com/api/docs/models/gpt-image-2.6-flare) is aimed at faster iteration. Your ChatGPT subscription and its Codex endpoint must support the selected model; availability in the public Image API alone does not imply subscription access. An unsupported model produces the upstream error. The plugin does not silently switch to a different model or billing method, and this setting does not affect the xAI connector.

### Dispatcher model (picked for your plan)

The OpenAI connector sends each request through a Codex chat model (the *dispatcher*) that calls the `image_generation` tool. Which chat models a ChatGPT account can use depends on its plan, so the plugin chooses automatically:

1. It reads the Codex model catalog for your account (`/backend-api/codex/models`), skips hidden models, and orders the rest by the server's priority, best first. Results are cached per account for an hour.
2. If the server refuses a dispatcher as unavailable to your account (`model_not_found` / `model_not_in_accessible_catalog`), the plugin tries the next one and skips the refused model for the rest of the session. Other errors are never retried.
3. If the catalog can't be read, it uses the built-in default dispatcher.

To pin a dispatcher instead, set `openaiDispatcherModel`. A pinned model turns off discovery and fallback:

```jsonc
"options": { "openaiDispatcherModel": "gpt-6.1-sol" }
```

Codex image generation also depends on the plan. On plans without it, such as ChatGPT Free, the server removes the `image_generation` tool from every request; the plugin reports this directly instead of trying other models. Use the xAI connector or a plan that includes image generation.

This only selects the chat model that runs the tool. Image model selection is independent of dispatcher selection.

### Using Gemini (Nano Banana)

Add a Gemini API key with `/connect` → Google, or set `GEMINI_API_KEY` (or `GOOGLE_API_KEY`) in the environment of the OpenCode service. The OpenCode connection wins when both exist. Select a Google session model to use this connector, or make it the fallback:

```jsonc
"options": { "fallbackConnector": "google", "googleModel": "gemini-3-pro-image" }
```

`googleModel` is optional. Without it, a 404 tries the remaining discovered candidates, then the bundled fallbacks. A model you set is used as-is. Other good choices: `gemini-3-pro-image` (Nano Banana Pro, best quality and 4K) and `gemini-3.1-flash-lite-image` (cheapest). Requests go to `https://generativelanguage.googleapis.com/v1beta/models/<model>:generateContent` with the key in the `x-goog-api-key` header, never in the URL.

Google option support:

- `aspect_ratio`: `auto`, `1:1`, `2:3`, `3:2`, `3:4`, `4:3`, `4:5`, `5:4`, `9:16`, `16:9`, `21:9`. `size` selects shape only, as with xAI.
- `resolution`: `1k`, `2k`, `4k`; above `1k` needs Gemini 3 or newer.
- `quality` and `background` are not in the Google schema.
- `edit_image` sends, by default, one to five PNG, JPEG, or WebP references inline. Output is converted locally with Sharp to match `output_format`.

### Using Grok Imagine

The plugin reuses your active xAI connection, including SuperGrok subscription OAuth. If needed, run `/connect`, select xAI, and sign in with your subscription or supply an API key. Credentials are resolved through OpenCode again at execution so refreshed OAuth tokens are used. Both authentication types use `https://api.x.ai/v1/images/generations` and `/images/edits`; account limits and model access still apply. Select an xAI session model to use its image connector, or configure it as the fallback for sessions without an available connector:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "@apoorvdarshan/opencode-image-gen",
      "options": { "fallbackConnector": "xai" },
    },
  ],
}
```

An explicit primary connector takes precedence over the session provider. Fallback occurs only when a connector's connection is unavailable, not after an API error or unsupported option. Credentials stay in OpenCode's integration system, not plugin options.

Before each model request, the plugin resolves the effective connector and presents only its supported arguments. For example, an xAI session falling back to OpenAI sees OpenAI's schema, without `aspect_ratio` or `resolution`. The schema fixes the required `connector` argument to the selected connector; it is not a user-selectable override.

The selection is pinned for that call. If its credentials become unavailable before execution, the call fails with a retry message. The next model request resolves fallback again and gets the corresponding schema. If no connector is available, image tools are omitted for that request with connection guidance.

## Tools

Ask any agent in natural language. It will pick the matching tool.

Image tools are **direct tools**, not Code Mode tools: call `generate_image` or `edit_image` directly, rather than `tools.generate_image()` inside `execute`. OpenCode builds the Code Mode catalog before per-request context hooks, so direct registration is needed for connector-specific schemas. Schemas are request-local, including when multiple sessions use different connectors concurrently.

### `list_image_models`

Available in version 0.2.0 and later.

Ask “List my xAI image models and their settings” in chat, then “Use the second model for this image.” The list tool takes a `connector` (`openai`, `xai` or `google`) and makes no generation request. Choose models from the active image connector for generation and editing.

The list shows compatible stable models, the default, and the source of each entry (catalog, configured pin or bundled fallback). Explicitly deprecated, retired or hidden entries are excluded when reported by the provider. A per-call `model` overrides the configured default for that request only. Automatic mode prefers the highest compatible version; editing skips models that report zero reference inputs.

The `reported` keys identify provider-supplied settings. Catalogs often expose only IDs. Other settings use plugin defaults and may differ from your plan. The next chat turn exposes cached model IDs and setting choices; the selected model is checked before upload. Supported metadata covers resolutions, ratios, quality, sizes, backgrounds, formats and reference limits, with a local ceiling of 16 references. New request fields and model families still need connector support.

### `generate_image`

Generates a brand-new image from text through the configured AI image-generation connector. It does not accept source images and does not perform local image processing.

| Argument | Values | Default |
| --- | --- | --- |
| `connector` | Single value fixed by the current tool schema: `openai`, `xai`, or `google` | required; selected automatically |
| `model` | An ID from `list_image_models` | configured pin or automatic |
| `prompt` | Image description | required |
| `size` | `auto`, `1024x1024`, `1536x1024`, `1024x1536` | `auto` |
| `aspect_ratio` | xAI: `auto`, `1:1`, `3:4`, `4:3`, `9:16`, `16:9`, `2:3`, `3:2`, `9:19.5`, `19.5:9`, `9:20`, `20:9`, `1:2`, `2:1`, `21:9`, `5:2`. Google: see above | service default |
| `resolution` | xAI: `1k`, `2k`. Google: `1k`, `2k`, `4k` | service default (`1k`) |
| `quality` | `auto`, `low`, `medium`, `high` (not offered for Google) | `auto` |
| `background` | `auto`, `opaque`, `transparent` | `auto` |
| `output_format` | `png`, `webp`, `jpeg` | `png` |
| `directory` | Directory relative to the session working directory; use `.` for the working directory | required |
| `file_name` | Filename only; extension must match `output_format` | required |

### `edit_image`

Reference-guided **generation**. It sends local images to the configured AI connector and creates a separate output image. It never modifies the reference files locally. Do not use it for deterministic operations such as cropping, resizing, rotating, compression, or format conversion.

It accepts the same fields as `generate_image`, plus:

| Argument | Values | Default |
| --- | --- | --- |
| `images` | Project-local paths up to the listed limit (default five) | required |

### xAI option support

- `size` selects shape only: `1024x1024` → `1:1`, `1536x1024` → `3:2`, `1024x1536` → `2:3`. Exact pixel dimensions are not guaranteed, and outputs are not resized.
- Use `aspect_ratio` and `resolution` for native Grok controls. An explicit `size` cannot be combined with `aspect_ratio`. Both native fields are rejected by the OpenAI connector.
- Omitted aspect ratio leaves generation to the model and editing to the service default (the first reference image's ratio).
- `quality` supports `auto`, `low`, and `medium`; `high` is rejected. The service currently uses low for automatic generation and medium for automatic editing.
- `background` is absent from the xAI schema and must be omitted; the connector uses `auto` internally.
- References must be PNG, JPEG, or WebP. GIF is rejected by xAI.
- PNG, WebP, and JPEG outputs are supported. xAI's returned image is converted locally with Sharp when needed to match `output_format`; file bytes, extension, and MIME agree. Converting a JPEG to PNG does not add transparency or recover lost detail.

Example tool input when the xAI connector is selected:

```json
{
  "connector": "xai",
  "prompt": "A watercolor lighthouse at dawn",
  "aspect_ratio": "16:9",
  "resolution": "2k",
  "quality": "medium",
  "directory": "generated",
  "file_name": "lighthouse.png"
}
```

Directories and reference paths resolve from the active session's working directory. Absolute directories and reference paths are allowed only if they stay inside that working directory. `file_name` cannot contain a directory. Existing outputs are never overwritten; the plugin writes `name-v2.png`, `name-v3.png`, and so on.

## How it works

1. Before model dispatch, the plugin uses the configured primary connector or the effective request provider and resolves its image connector or the configured fallback through `ctx.integration.connection`.
2. It narrows the direct tool schemas to that connector's arguments, with a fixed `connector` value.
3. At execution, it validates the supplied arguments, reads the session working directory, and resolves the pinned connector's credentials again. It does not switch connectors mid-call.
4. OpenAI sends a Responses request to ChatGPT's Codex backend with the hosted `image_generation` tool using the configured OpenAI image model. xAI sends a JSON request to `https://api.x.ai/v1/images/generations` or `/edits` using the selected image model and base64 output. Google sends a `generateContent` request to the Gemini API with image output enabled.
5. The returned image is written inside the session working directory and returned as OpenCode file content so the model can inspect it.

Credentials are used only for connector requests and are not added to tool output. Provider HTTP errors include the status and verbatim response body; Codex stream failures preserve the full error event, including codes and messages. Connection-resolution errors are also surfaced to the model. Whenever fallback is selected, the model context and tool descriptions identify the fallback connector and the reason. Result metadata identifies the connector, model, and billing mode (`subscription` or `api`).

## Limitations

- This is an unofficial third-party plugin, not affiliated with OpenAI, xAI, Google, or OpenCode.
- Subscription image generation uses the undocumented Codex endpoint OpenCode already uses for ChatGPT chat (`https://chatgpt.com/backend-api/codex/responses`). It can change without notice.
- Pixel-precise mask inpainting is not supported on the OAuth path.
- Image availability and usage limits depend on the connected ChatGPT account. If the subscription endpoint rejects Sunburst, the tool reports the error instead of silently switching to another model, provider, or billing method.

Use must comply with OpenAI's [Terms of Use](https://openai.com/policies/row-terms-of-use/) and [Usage Policies](https://openai.com/policies/usage-policies/).

For xAI capabilities and billing, see the official [image generation guide](https://docs.x.ai/developers/model-capabilities/images/generation), [image editing guide](https://docs.x.ai/developers/model-capabilities/images/editing), and [pricing](https://docs.x.ai/developers/pricing).

For Gemini image models and billing, see Google's [image generation guide](https://ai.google.dev/gemini-api/docs/image-generation) and [pricing](https://ai.google.dev/gemini-api/docs/pricing).

## Development

```sh
bun install
bun run check
npm pack --dry-run
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for local plugin setup and contribution guidelines.
