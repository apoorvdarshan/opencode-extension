# Releasing OpenCode Fallback Chains

Run from the repository root with Node.js 22+, npm, Git, tar, GitHub CLI
(`gh auth login`) and OpenCode V2 on PATH (or set `OPENCODE_BIN`).
Publishing also requires an npm login as the package owner. Use the npm CLI
for authentication. Never put credentials in this repository.

1. Prepare the intended stable version in `plugins/fallback-chains/package.json`, commit and push
   to `main`. Write the user-facing changes in a Markdown file outside
   the checkout. The script never changes versions.
2. Validate the committed source. Replace X.Y.Z with the bare package version:

   ```sh
   node scripts/release.mjs fallback-chains X.Y.Z
   ```

   This tests a temporary copy of HEAD (unit tests and an isolated OpenCode
   run against a mock provider), packs it, and checks npm and GitHub.
   New versions also run `npm publish --dry-run`. An already published version
   reports artifact comparisons instead. Different bytes are expected after
   source changes; choose a new version before publishing them.
3. Only after release approval, confirm the full package and version:

   ```sh
   node scripts/release.mjs fallback-chains X.Y.Z --publish @apoorvdarshan/opencode-fallback-chains@X.Y.Z ../notes.md
   ```

   This requires a clean checkout matching GitHub’s `main`. It repeats the
   tests, publishes one public npm tarball, verifies its SHA-512 and the
   `latest` tag, then creates `fallback-chains-vX.Y.Z` at the tested commit. It verifies the
   same tarball’s SHA-256 on the GitHub draft before making the release public.

If a step fails, check both services and retry the same command from the
same commit with the same notes and npm version. Matching steps are skipped.
A conflicting tag, asset, published package or release stops the command.
Never move a tag or replace an existing package to force a retry.
