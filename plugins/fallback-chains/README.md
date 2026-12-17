# OpenCode Fallback Chains

When your model hits a limit or goes offline, **OpenCode retries the same request on the next model you chose**. You stay in the same session, and you don’t have to paste your prompt again.

![Example fallback chain: Fable hits a rate limit, Opus is overloaded, and DeepSeek Flash replies.](docs/chain.svg)

In this example, if Opus answers, the chain stops there. If Opus is overloaded too, DeepSeek Flash gets a turn. **Your next message goes to whichever model took over.** Use the model picker to switch back when you’re ready.

## Set up your first chain

1. Run `opencode models` to see the model IDs available to you.
2. Use the [OpenCode Extension package](https://www.npmjs.com/package/@apoorvdarshan/opencode-extension) in `~/.config/opencode/opencode.json`. If it is already installed, add `fallbackChains` to its options. The example below disables image tools.
3. Replace the example entries with models you use, in the order you want to try them.

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "@apoorvdarshan/opencode-extension",
      "options": {
        "imageGen": { "enabled": false },
        "fallbackChains": {
          "chains": {
            "claude-agent": [
              "claude-agent/fable",
              "claude-agent/opus",
              "opencode-go/deepseek-*-flash#max"
            ]
          }
        }
      }
    }
  ]
}
```

Save the file. OpenCode V2 loads the plugin automatically. Run `opencode plugin list` and look for `opencode-extension`.

The key `claude-agent` tells the plugin **which provider this list applies to**. If you’re already on Opus, the next stop is DeepSeek Flash. If you’re on Sonnet, which isn’t listed, the plugin starts at Fable.

**Before crossing providers:** The next provider receives the retried request and its context. Its rates and data policies apply. Keep every entry on the same provider if you want to keep requests there.

## When does it switch?

| What happened? | What the plugin does |
| --- | --- |
| Rate limit, quota, credit cap, overload, or server outage | Retries immediately on the next available model. |
| Sign-in failure or ordinary bad request | Leaves the session on its current model. |
| A fallback is missing, disabled, or lacks the requested effort | Skips that entry. |
| No usable fallback remains | Hands the error back to OpenCode. |

By default, the plugin skips a failed model for **10 minutes** in that session to prevent loops. On macOS, [optional CodexBar checks](docs/reference.md#subscription-usage-on-macos) skip exhausted Claude and Codex subscriptions until reset. The timer doesn’t switch you back.

<details>
<summary><strong>Why didn’t my session switch?</strong></summary>

Check that the provider ID matches your session and at least one later model is available. A failed background request on a different model won’t move your session.

To see what happened, run:

```sh
tail -n 10 ~/.local/share/opencode/log/model-fallback.log
```

`switch` shows the old and new models. `exhausted` means the chain ran out of usable entries.

</details>

[Multiple providers, wildcards, and effort levels](docs/reference.md) · [npm](https://www.npmjs.com/package/@apoorvdarshan/opencode-extension) · [MIT license](LICENSE)

The retry approach and parts of the entry parser come from [vimtor’s opencode-fallback-model](https://github.com/vimtor/opencode-plugins/tree/main/packages/opencode-fallback-model).
