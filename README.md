# OpenCode Fallback Chains

This OpenCode V2 plugin lets you choose backup models for each provider. When your model hits a limit or goes offline, **OpenCode retries the same request on the next model you chose**. You stay in the same session, and you don’t have to paste your prompt again.

![Example fallback chain: Fable hits a rate limit, Opus is overloaded, and DeepSeek Flash replies.](docs/chain.svg)

In this example, if Opus answers, the chain stops there. If Opus is overloaded too, DeepSeek Flash gets a turn. **Your next message goes to whichever model took over.** Use the model picker to switch back when you’re ready.

## Set up your first chain

1. Run `opencode models` to see the model IDs available to you.
2. Add the [npm plugin](https://www.npmjs.com/package/@apoorvdarshan/opencode-fallback-chains) to `~/.config/opencode/opencode.json`. If you already have a `plugins` list, append just the object inside it.
3. Change `claude-agent` under `chains` to your starting provider’s ID. List your models in retry order using `provider/model` or `provider/model#effort`.

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "@apoorvdarshan/opencode-fallback-chains",
      "options": {
        "chains": {
          "claude-agent": [
            "claude-agent/fable",
            "claude-agent/opus",
            "opencode-go/deepseek-*-flash#max"
          ]
        }
      }
    }
  ]
}
```

In the last entry, `*` selects the highest matching version of DeepSeek Flash. If that version doesn’t support `#max`, the plugin skips it.

The chain starts from your current model. In this example, a failure on `claude-agent/opus` goes straight to DeepSeek Flash. A failure on `claude-agent/sonnet` starts at Fable because Sonnet isn’t listed.

**Before crossing providers:** The next provider receives the retried request and its context. Its rates and data policies apply. Keep every entry on the same provider if you want to keep requests there.

Save the file, then run `opencode plugin list` and look for `model-fallback`. Changes to the chain take effect on save without a restart.

## When does it switch?

| What happened? | What the plugin does |
| --- | --- |
| Rate limit, quota, credit cap, overload, or server outage | Retries immediately on the next available model. |
| Sign-in failure or ordinary bad request | Leaves the session on its current model. |
| A fallback is missing, disabled, or lacks the requested effort | Skips that entry. |
| No usable fallback remains | Hands the error back to OpenCode. |

The plugin skips a failed model for **10 minutes** in that session to prevent loops. The timer doesn’t switch you back.

<details>
<summary><strong>Why didn’t my session switch?</strong></summary>

Check that the provider ID matches your session and at least one later model is available. A failed background request on a different model won’t move your session.

To see what happened, run:

```sh
tail -n 10 ~/.local/share/opencode/log/model-fallback.log
```

`switch` shows the old and new models. `exhausted` means the chain ran out of usable entries. Review provider error messages for sensitive details before sharing logs. See [log settings](docs/reference.md#errors-and-logs) to change the path or disable file logging.

</details>

[Multiple providers, wildcards, and effort levels](docs/reference.md) · [npm](https://www.npmjs.com/package/@apoorvdarshan/opencode-fallback-chains) · [MIT license](LICENSE)

The retry approach and parts of the entry parser come from [vimtor’s opencode-fallback-model](https://github.com/vimtor/opencode-plugins/tree/main/packages/opencode-fallback-model).
