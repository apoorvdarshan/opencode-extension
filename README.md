# OpenCode Image Gen

Generate and edit images in OpenCode V2 with your **ChatGPT subscription**. Sign in with ChatGPT via OAuth and use your plan’s image allowance. No separate API key needed if your plan includes Codex image generation.

You can also use **SuperGrok** or an API key from OpenAI, xAI, or Google.

## Make your first image

Install the [npm package](https://www.npmjs.com/package/@apoorvdarshan/opencode-image-gen) in your terminal:

```sh
opencode plugin add @apoorvdarshan/opencode-image-gen
```

In OpenCode, run `/connect`, choose **OpenAI**, and sign in with **ChatGPT**. If you’re already signed in, skip this step. Start a chat with an OpenAI model and try these two prompts, one at a time:

```text
Draw a pixel-art lighthouse on a rocky coast at sunset. Save it as sunset.png.
```

**Edits upload the reference image to your provider** and leave the original untouched. Check the saved filename before you edit: if `sunset.png` already existed, use the new name (for example, `sunset-v2.png`) in the next prompt.

```text
Edit sunset.png. Keep the lighthouse, turn the sun into a crescent moon,
and switch on the beam. Save the result as night.png.
```

![Illustration of the two prompts: a pixel lighthouse at sunset, then its beam shining over a moonlit sea](docs/lighthouse.svg)

Both files land in your working directory. To edit an image you already have, put it inside that directory and use its relative path, such as `art/coast.webp`, in the edit prompt.

[See a graphic made with the plugin](https://x.com/apoorvdarshan/status/2133149538290741267) · [Browse settings and examples](docs/reference.md)

## Which account pays for the image?

| Image provider | Choose in `/connect` | Usage counts against |
| --- | --- | --- |
| GPT Image | OpenAI → ChatGPT | Your eligible ChatGPT plan |
| Grok Imagine | xAI → SuperGrok | Your SuperGrok plan with Imagine access |
| GPT Image or Grok Imagine | OpenAI or xAI → API key | The corresponding API account |
| Gemini (Nano Banana) | Google → [Gemini API key](https://aistudio.google.com/apikey) | Your Gemini API quota |

## Can I use GPT Image while chatting with Claude?

Yes. By default, the plugin follows your chat provider. For chats with Claude or another provider without an image tool, set `fallbackConnector` to `openai` in the plugin’s `options`. [See the npm configuration example](docs/reference.md#provider-routing).

To **always use GPT Image**, even in a Grok or Gemini chat, use the GitHub version. It adds `primaryConnector`, which npm 0.2.0 doesn’t have. Replace the existing plugin entry in your OpenCode config with this one:

```json
{
  "package": "github:apoorvdarshan/opencode-image-gen",
  "options": {
    "primaryConnector": "openai",
    "fallbackConnector": "xai"
  }
}
```

This checks OpenAI first and uses xAI only if the OpenAI connection is unavailable. A quota error or failed generation stops the request. The plugin won’t resend your prompt or images to another provider.

## How do I pick a model?

Ask **“List my OpenAI image models and their settings.”** Then try **“Use the second one for this edit.”** Listing models doesn’t generate an image. Leave the choice open and the plugin picks the newest compatible stable version it can find.

<details>
<summary><strong>Missing tools, duplicate tools, or an access error?</strong></summary>

- **No image tools:** Check `/connect` and your chat provider. If they differ, [configure a fallback](docs/reference.md#provider-routing).
- **Duplicate tools:** Keep one copy of the plugin. Remove the upstream entry if you switched versions. If OpenCode’s built-in image tool is enabled, set `experimental.image_generate` to `false`.
- **Chat works but images fail:** Check that your plan includes Codex image generation or that your API key has image quota. A model appearing in a catalog doesn’t guarantee access.

</details>

## About

This independent MIT-licensed plugin builds on [Marcio Costa Silva’s original plugin](https://github.com/mcostasilva/opencode-image-gen) and includes the former [Gemini plugin](https://github.com/apoorvdarshan/opencode-gemini-imagegen-plugin). The ChatGPT connection relies on an undocumented Codex endpoint that can change.

[Reference](docs/reference.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [License](LICENSE)
