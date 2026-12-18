# Reporting a vulnerability

[Report a vulnerability privately](https://github.com/apoorvdarshan/opencode-extension/security/advisories/new). Include the plugin, version, impact and a minimal example. Omit credentials, private prompts, images and session logs. Security fixes land on `main`.

- [Image Gen](plugins/image-gen/SECURITY.md) sends reference images and prompts to the selected image provider.
- [Fallback Chains](plugins/fallback-chains/README.md) can retry a request with its context on another provider. Only include providers you trust with that context.
- [Auto Titles](README.md#auto-titles) sends a title and conversation excerpts to the thread model or your selected provider. Plugin storage keeps thread preferences, message IDs and title hashes. Bulk refresh can replace older handwritten titles you select.
