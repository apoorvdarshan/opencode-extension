// Manual release from a clean, pushed main. See docs/releasing.md.
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const repo = "apoorvdarshan/opencode-extension"
const [version, action, confirmation, notesFile, ...extra] = process.argv.slice(2)
const name = `@${repo}`
const registry = "https://registry.npmjs.org/"
const spec = `${name}@${version}`
const tag = `v${version}`
const publish = action === "--publish"

function check(ok, message) {
  if (!ok) throw new Error(message)
}

function output(cmd, ...args) {
  return execFileSync(cmd, args, { encoding: "utf8" }).trim()
}

function run(cmd, ...args) {
  const env = { ...process.env }
  if (cmd !== "npm" || args[0] !== "publish") {
    delete env.NODE_AUTH_TOKEN
    delete env.NPM_TOKEN
    delete env.NPM_CONFIG_USERCONFIG
  }
  execFileSync(cmd, args, { stdio: "inherit", env })
}

async function registryInfo() {
  const response = await fetch(registry + name.replace("/", "%2f"), { cache: "no-store" })
  if (response.status === 404 && version === "1.0.0") return { latest: "0.0.0" }
  check(response.ok, `Registry lookup failed: ${response.status}`)
  const data = await response.json()
  check(data.name === name && data.versions, "Unexpected registry response")
  return { latest: data["dist-tags"].latest, existing: data.versions[version] }
}

function remote(ref) {
  return output("git", "ls-remote", `https://github.com/${repo}.git`, ref).split("\t")[0]
}

function release() {
  const rows = output("gh", "api", `repos/${repo}/releases`, "--paginate",
    "--jq", `.[] | select(.tag_name == "${tag}") | @json`)
  return rows ? JSON.parse(rows) : null
}

async function main() {
  check(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version) &&
    (action === undefined || (publish && confirmation === spec && notesFile && !extra.length)),
    `Usage: node scripts/release.mjs X.Y.Z [--publish ${name}@X.Y.Z NOTES.md]`)
  const notes = publish && readFileSync(notesFile, "utf8").trim()
  if (publish) check(notes, "Release notes are required")
  const root = fileURLToPath(new URL("../", import.meta.url))
  process.chdir(root)
  const head = output("git", "rev-parse", "HEAD")
  const manifest = JSON.parse(output("git", "show", `${head}:package.json`))
  check(manifest.name === name && manifest.version === version &&
    manifest.repository.url === `git+https://github.com/${repo}.git`, "Wrong package, repository or version")
  const tagRef = `refs/tags/${tag}`
  const tagged = remote(tagRef)
  const current = release()
  const { latest, existing } = await registryInfo()
  if (publish) {
    check(output("gh", "api", `repos/${repo}`, "--jq", ".permissions.push") === "true", "Check GitHub access")
    check(output("git", "branch", "--show-current") === "main" && !output("git", "status", "--porcelain") &&
      remote("refs/heads/main") === head, "Publish from a clean main matching GitHub")
    check(!tagged || tagged === head, `${tag} points to another commit`)
    check(!current || (tagged && !current.prerelease && current.body?.trim() === notes),
      "Conflicting GitHub release or release notes")
    check(existing ? latest === version : version.localeCompare(latest, "en", { numeric: true }) > 0,
      `Refusing to move latest backwards from ${latest}`)
  }

  // Test and pack only tracked files at the selected commit, including on a retry.
  const dir = mkdtempSync(join(tmpdir(), "release-"))
  try {
    const archive = join(dir, "source.tar")
    run("git", "archive", "-o", archive, head)
    run("tar", "-xf", archive, "-C", dir)
    rmSync(archive)
    process.chdir(dir)
    run("bun", "install", "--frozen-lockfile", "--ignore-scripts")
    run("bun", "install", "--cwd", "plugins/image-gen", "--frozen-lockfile", "--ignore-scripts")
    run("bun", "run", "test")
    // npm 12 keys results by package name; earlier releases returned an array.
    const packs = Object.values(JSON.parse(output("npm", "pack", "--json", "--ignore-scripts")))
    check(packs.length === 1, "Expected exactly one tarball")
    const [pack] = packs
    const file = pack.filename
    check(file === `${name.slice(1).replace("/", "-")}-${version}.tgz`, "Unexpected tarball name")
    const bytes = readFileSync(file)
    const integrity = "sha512-" + createHash("sha512").update(bytes).digest("base64")
    const digest = "sha256:" + createHash("sha256").update(bytes).digest("hex")
    check(pack.name === name && pack.version === version && pack.integrity === integrity &&
      ["index.js", "plugins/image-gen/src/index.ts", "plugins/fallback-chains/index.js"]
        .every(path => pack.files.some(f => f.path === path)), "Unexpected npm tarball")
    const consumer = join(dir, "consumer")
    run("npm", "install", "--prefix", consumer, "--ignore-scripts", "--no-audit", "--no-fund", join(dir, file))
    run("env", `EXTENSION_DIR=${join(consumer, "node_modules", name)}`, "bash", "plugins/fallback-chains/test/e2e.sh")
    console.log(`${file} ${digest}`)
    const asset = current?.assets.find(a => a.name === file)
    const npmArgs = ["publish", join(dir, file), "--ignore-scripts", "--registry", registry, "--access", "public", "--tag", "latest"]
    if (!publish) {
      if (!existing) run("npm", ...npmArgs, "--dry-run")
      else console.log(`Already on npm; skipping publish. Tarball matches: ${existing.dist.integrity === integrity}`)
      console.log(`Dry run: ${tag} at ${tagged || "no commit"}; GitHub asset matches: ${asset?.digest === digest}`)
      return
    }
    check(!asset || asset.digest === digest, "GitHub asset differs; refusing to overwrite")
    check(!existing || existing.dist.integrity === integrity, "Already on npm with different contents")
    check(remote("refs/heads/main") === head, "main moved during validation")
    if (!existing) {
      check(output("npm", "whoami", "--registry", registry) === "apoorvdarshan", "Check npm login")
      run("npm", ...npmArgs)
    }
    const live = await registryInfo()
    check(live.latest === version && live.existing?.dist.integrity === integrity,
      "npm verification failed. Check the registry before retrying.")
    process.chdir(root)
    if (!tagged) run("gh", "api", `repos/${repo}/git/refs`, "-f", `ref=${tagRef}`, "-f", `sha=${head}`, "--silent")
    check(remote(tagRef) === head, "Tag verification failed")
    if (!current) run("gh", "release", "create", tag, "-R", repo, "--draft", "--verify-tag",
      "--target", head, "--title", `OpenCode Extension ${tag}`, "--notes", notes)
    if (!asset) run("gh", "release", "upload", tag, join(dir, file), "-R", repo)
    const verified = row => row?.assets.some(a => a.name === file && a.digest === digest)
    check(verified(release()), "GitHub asset verification failed")
    if (!current || current.draft) run("gh", "release", "edit", tag, "-R", repo, "--draft=false", "--latest")
    const result = release()
    check(result && !result.draft && !result.prerelease && remote(tagRef) === head && verified(result),
      "GitHub release verification failed")
    console.log(`Verified ${spec} and ${result.html_url}`)
  } finally {
    process.chdir(root)
    rmSync(dir, { recursive: true, force: true })
  }
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
