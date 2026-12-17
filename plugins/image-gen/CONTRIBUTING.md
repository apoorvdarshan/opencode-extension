# Contributing

Contributions are welcome through issues and pull requests.

## Development

Requirements:

- Bun 1.3.14 or newer
- OpenCode V2 for manual plugin testing

Install dependencies and run all checks:

```sh
bun install
bun run check
npm pack --dry-run
```

For local OpenCode testing, use the example configuration with the absolute path to the repository root as `package`. Install dependencies at the root first. Do not commit local configuration, credentials, generated images, or OAuth tokens.

Keep changes focused and include tests for behavior changes. Any live-credential testing must remain optional; automated tests must use mocks.

For an optional xAI smoke test, connect an xAI API key through `/connect` and select an xAI session model. Generate a PNG with `aspect_ratio: "16:9"`, then use it as an `edit_image` reference. Confirm that the output opens as PNG, the reference is unchanged, and metadata reports `connector: "xai"` and `billing: "api"`. These requests use paid xAI API credits.
