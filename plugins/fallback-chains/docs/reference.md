# Fallback chain reference

[Quick start](../README.md) · [OpenCode configuration](https://opencode.ai/docs/config)

## Separate chains for separate accounts

A Claude subscription (`claude-agent`) and an Anthropic API account (`anthropic`) have separate limits. To keep each account’s retries on that account, set `options.fallbackChains` to:

```json
{
  "chains": {
    "claude-agent": ["claude-agent/fable", "claude-agent/opus"],
    "anthropic": ["anthropic/opus", "anthropic/sonnet"]
  }
}
```

Here, a Claude subscription session on Fable retries on Opus. An Anthropic API session on Opus retries on Sonnet. If you want to cross providers, put another provider’s model at the end of the list. That provider receives the request and may charge for it. Switching models can also lose prompt-cache savings.

### Which list wins?

For 10 minutes after each automatic switch, a failure on the selected model continues from the next entry in the original chain. This prevents a second provider’s chain from sending the session back to another version of the first model. An exhausted chain stops there. After that window, or on a different model, selection starts again:

1. The current model’s provider has its own chain. Use it.
2. Otherwise, use the first chain containing the current model. This lets a session keep moving after a cross-provider switch.
3. Otherwise, use the `"*"` chain if configured.

If no chain applies, OpenCode handles the error normally. A `"*"` chain can send requests from many providers to the same fallback. For example, `"*": ["opencode-go/deepseek-*-flash#max"]` gives otherwise unmatched providers a single backup.

## Model names and effort

Run `opencode models` to find IDs. Each entry is `provider/model` with an optional `#effort` suffix.

| Example | Meaning |
| --- | --- |
| `openai/gpt-6.2-sol` | Use this exact model ID if available. |
| `anthropic/opus` | Use the exact `opus` ID if present, otherwise resolve the Claude family. Supported families are `fable`, `opus`, `sonnet`, and `haiku`. |
| `opencode-go/deepseek-*-flash` | Pick the highest matching version. Check the pattern against the IDs your provider offers. |
| `opencode-go/deepseek-*-flash#max` | Request the `max` effort variant. Skip the entry if that variant is unavailable. |

Without `#effort`, an entry matches the current model at any effort. When selected as a fallback it runs at its default effort. Changing effort alone won’t retry the same model.

The plugin walks forward from the first matching entry. If the current model isn’t listed, it starts at the top. It skips unavailable entries and models that failed recently in the same session.

## Subscription usage on macOS

Set `"codexBarUsage": true` beside `chains` if CodexBar tracks the same Claude and Codex accounts as OpenCode. On a retry, the plugin reads CodexBar’s local widget snapshot. It makes no network calls. Usage can lag until CodexBar refreshes. This assumes one account per provider.

A full session or weekly window skips that subscription until reset. A Fable-only limit skips just Fable. Claude maps to `claude-agent`, Codex to `openai`; Anthropic API billing is separate. Manual selections and initial requests are unaffected. The original retry order still applies for 10 minutes.

OpenCode 2.6.4 can report the rejected Claude Agent window directly. A shared five-hour or weekly limit skips all Claude Agent models, even before CodexBar refreshes. A family-specific limit leaves other families available. The plugin uses the reported reset time or retry delay and discards the response body.

The plugin shares scope names and deadlines across chats in `$XDG_DATA_HOME/opencode/model-fallback/quota.json` (default data directory: `~/.local/share`). If the snapshot is unavailable it uses saved deadlines and provider errors. A quota denial without a known reset blocks the failed model for 24 hours. Clear that file when switching accounts. Transient failures stay session-local: 5 minutes for overload, 15 for rate limits and 10 otherwise.

## Errors and logs

HTTP 429, 402, and 5xx errors trigger fallback. The plugin also checks error types and messages for rate limits, quota or billing caps, overload, and unavailability. HTTP 401, authentication failures and content filter refusals never trigger a switch.

A switch produces a line like this:

```text
2026-12-10T15:41:48.054Z switch session=ses_... agent=build from=claude-agent/fable#max to=claude-agent/opus status=429 type=provider.rate-limit message="Rate limit exceeded"
```

By default the file is `~/.local/share/opencode/log/model-fallback.log`, or `$XDG_DATA_HOME/opencode/log/model-fallback.log` if set. Put `log` alongside `chains` in `options.fallbackChains` to choose a different path. Set `"log": false` to disable the file. The server still writes to standard error.

The plugin logs provider error messages, which can contain sensitive details. Review them before sharing. If no valid chains load, the plugin stays idle and prints a warning to standard error.

## Local development

Use the absolute path to a local clone in `package` instead of the npm name. Run both checks before changing the plugin:

```sh
npm test
npm run test:e2e
```

The unit tests need Node.js. The end-to-end script runs an isolated OpenCode server with temporary XDG directories and a local mock provider. It uses `opencode` from `PATH` or the CLI bundled with Rune on macOS. Set `OPENCODE_BIN` to test another build.

See also [OpenCode’s fallback feature request](https://github.com/anomalyco/opencode/issues/48991) and [vimtor’s single-chain plugin](https://github.com/vimtor/opencode-plugins/tree/main/packages/opencode-fallback-model).
