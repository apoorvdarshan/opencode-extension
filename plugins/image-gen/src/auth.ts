import type { Context } from "@opencode-ai/plugin/promise/plugin"
import { ConnectorUnavailableError } from "./errors.ts"
import type { CodexAuth } from "./types.ts"

const ACCOUNT_CLAIM = "https://api.openai.com/auth"

export const resolveXaiAuth = async (integration: Context["integration"]): Promise<{
  bearer: string
  billing: "subscription" | "api"
}> => {
  const connection = await integration.connection.active("xai")
  const credential = connection ? await integration.connection.resolve(connection) : undefined
  if (credential?.type === "oauth" && credential.access.trim()) {
    return { bearer: credential.access, billing: "subscription" }
  }
  if (credential?.type === "key" && credential.key.trim()) {
    return { bearer: credential.key, billing: "api" }
  }
  throw new ConnectorUnavailableError(
    "xai",
    "No active xAI connection. In OpenCode, run /connect and connect xAI with your SuperGrok subscription or an API key.",
  )
}

// Gemini API keys come from OpenCode's Google connection, or GEMINI_API_KEY /
// GOOGLE_API_KEY in the OpenCode service environment.
export const resolveGoogleAuth = async (
  integration: Context["integration"],
  env: Record<string, string | undefined> = process.env,
): Promise<{ key: string; billing: "api" }> => {
  const connection = await integration.connection.active("google")
  const credential = connection ? await integration.connection.resolve(connection) : undefined
  if (credential?.type === "key" && credential.key.trim()) return { key: credential.key, billing: "api" }
  const key = env.GEMINI_API_KEY?.trim() || env.GOOGLE_API_KEY?.trim()
  if (key) return { key, billing: "api" }
  throw new ConnectorUnavailableError(
    "google",
    "No Gemini API key. In OpenCode, run /connect and add a Google (Gemini) API key, or set GEMINI_API_KEY.",
  )
}

const CONNECT_HINT =
  "No active OpenAI connection. In OpenCode, run /connect and sign in with ChatGPT or add an OpenAI API key."

const API_KEY_HINT =
  "The active OpenAI connection is an API key. This plugin only supports ChatGPT subscription OAuth. Run /connect and sign in with ChatGPT."

export const accountIdFromAccessToken = (access: string): string => {
  const payload = access.split(".")[1]
  if (!payload) {
    throw new Error("The OpenAI OAuth access token is not a JWT.")
  }

  let decoded: string
  try {
    decoded = Buffer.from(payload, "base64url").toString("utf8")
  } catch {
    throw new Error("The OpenAI OAuth token payload is not valid base64url.")
  }

  let claims: unknown
  try {
    claims = JSON.parse(decoded)
  } catch {
    throw new Error("The OpenAI OAuth token payload is not valid JSON.")
  }

  if (claims === null || typeof claims !== "object") {
    throw new Error("The OpenAI OAuth token payload is invalid.")
  }

  const auth = (claims as Record<string, unknown>)[ACCOUNT_CLAIM]
  if (auth === null || typeof auth !== "object") {
    throw new Error("The OpenAI OAuth token has no ChatGPT account identifier.")
  }

  const accountId = (auth as Record<string, unknown>).chatgpt_account_id
  if (typeof accountId !== "string" || accountId.trim() === "") {
    throw new Error("The OpenAI OAuth token has no ChatGPT account identifier.")
  }

  return accountId
}

// Either ChatGPT subscription OAuth (Codex backend) or a platform API key
// (official Images API, billed per image).
export const resolveOpenAIAuth = async (
  integration: Context["integration"],
): Promise<{ type: "oauth"; auth: CodexAuth } | { type: "key"; key: string }> => {
  const connection = await integration.connection.active("openai")
  if (!connection) throw new ConnectorUnavailableError("openai", CONNECT_HINT)
  const credential = await integration.connection.resolve(connection)
  if (credential?.type === "key") {
    if (!credential.key.trim()) throw new ConnectorUnavailableError("openai", CONNECT_HINT)
    return { type: "key", key: credential.key }
  }
  return { type: "oauth", auth: oauthFromCredential(credential) }
}

export const resolveOpenAIOauth = async (
  integration: Context["integration"],
): Promise<CodexAuth> => {
  const connection = await integration.connection.active("openai")
  if (!connection) {
    throw new ConnectorUnavailableError("openai", CONNECT_HINT)
  }

  return oauthFromCredential(await integration.connection.resolve(connection))
}

const oauthFromCredential = (
  credential: Awaited<ReturnType<Context["integration"]["connection"]["resolve"]>>,
): CodexAuth => {
  if (!credential) {
    throw new ConnectorUnavailableError("openai", CONNECT_HINT)
  }
  if (credential.type !== "oauth") {
    throw new ConnectorUnavailableError("openai", API_KEY_HINT)
  }

  let accountId: string
  try {
    accountId = accountIdFromAccessToken(credential.access)
  } catch (error) {
    const message = error instanceof Error ? error.message : "The OpenAI OAuth token is invalid."
    throw new ConnectorUnavailableError("openai", message)
  }

  return {
    access: credential.access,
    accountId,
  }
}
