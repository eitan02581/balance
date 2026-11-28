import { createHash } from "node:crypto"
import { SignJWT } from "jose"
import { beforeAll, describe, expect, it } from "vitest"

import { createSessionToken } from "@/lib/auth"
import { exchange, isAllowedRedirect, issueCode, registerClient, resolveClient, verifyAccessToken } from "@/lib/mcp/oauth"

const CLAUDE = "https://claude.ai/api/mcp/auth_callback"
const verifier = "a".repeat(64)
const challenge = createHash("sha256").update(verifier).digest("base64url")

const ME = "me@gmail.com"

beforeAll(() => {
  process.env.SESSION_SECRET = "test-secret-test-secret-test-secret"
  process.env.MCP_ALLOWED_EMAILS = ` ${ME.toUpperCase()} , other@example.com`
})

async function codeFor(redirectUri = CLAUDE) {
  const client = (await registerClient({ redirect_uris: [redirectUri], client_name: "Claude" }))!
  return { clientId: client.clientId, code: await issueCode({ clientId: client.clientId, redirectUri, codeChallenge: challenge }, ME) }
}

describe("redirect allowlist", () => {
  it("accepts Claude, ChatGPT and localhost only", () => {
    expect(isAllowedRedirect(CLAUDE)).toBe(true)
    expect(isAllowedRedirect("https://chatgpt.com/connector_platform_oauth_redirect")).toBe(true)
    expect(isAllowedRedirect("http://localhost:6274/oauth/callback")).toBe(true)
    expect(isAllowedRedirect("https://evil.com/cb")).toBe(false)
    expect(isAllowedRedirect("https://claude.ai.evil.com/cb")).toBe(false)
    expect(isAllowedRedirect("http://claude.ai/cb")).toBe(false) // https only for remote hosts
    // exact callback only: no other paths, subdomains, query strings or ports on the trusted hosts
    expect(isAllowedRedirect("https://claude.ai/share/abc")).toBe(false)
    expect(isAllowedRedirect("https://evil.chatgpt.com/connector_platform_oauth_redirect")).toBe(false)
    expect(isAllowedRedirect("https://claude.ai/api/mcp/auth_callback?next=https://evil.com")).toBe(false)
    expect(isAllowedRedirect("https://claude.ai:8443/api/mcp/auth_callback")).toBe(false)
    // ChatGPT's per-connector callback: one id segment only
    expect(isAllowedRedirect("https://chatgpt.com/connector/oauth/AbC_123-xyz")).toBe(true)
    expect(isAllowedRedirect("https://chatgpt.com/connector/oauth/abc/extra")).toBe(false)
    expect(isAllowedRedirect("https://chatgpt.com/connector/oauth/abc?x=1")).toBe(false)
    expect(isAllowedRedirect("https://evil.chatgpt.com/connector/oauth/abc")).toBe(false)
    expect(isAllowedRedirect("https://chatgpt.com/connector/oauth/")).toBe(false)
  })

  it("refuses to register a client with any foreign redirect", async () => {
    expect(await registerClient({ redirect_uris: [CLAUDE, "https://evil.com/cb"] })).toBeNull()
    expect(await registerClient({})).toBeNull()
    const c = await registerClient({ redirect_uris: [CLAUDE], client_name: "Claude" })
    expect(await resolveClient(c!.clientId)).toEqual({ name: "Claude", redirectUris: [CLAUDE] })
  })

  it("never fetches metadata documents from other hosts", async () => {
    expect(await resolveClient("https://evil.com/client.json")).toBeNull()
    expect(await resolveClient("https://localhost/client.json")).toBeNull() // loopback is fine for redirects, never for fetches
    expect(await resolveClient("https://127.0.0.1:3000/client.json")).toBeNull()
  })
})

describe("token exchange", () => {
  it("issues a working access token for the right PKCE verifier", async () => {
    const { clientId, code } = await codeFor()
    const res = await exchange(new URLSearchParams({ grant_type: "authorization_code", code, code_verifier: verifier, client_id: clientId, redirect_uri: CLAUDE }))
    expect("access_token" in res).toBe(true)
    if (!("access_token" in res)) return
    expect((await verifyAccessToken(res.access_token))?.scopes).toEqual(["finance:read"])

    const refreshed = await exchange(new URLSearchParams({ grant_type: "refresh_token", refresh_token: res.refresh_token }))
    expect("access_token" in refreshed && (await verifyAccessToken(refreshed.access_token))).toBeTruthy()
  })

  it("rejects a wrong verifier, a mismatched redirect, and swapped token kinds", async () => {
    const { code } = await codeFor()
    expect(await exchange(new URLSearchParams({ grant_type: "authorization_code", code, code_verifier: "b".repeat(64) }))).toMatchObject({ error: "invalid_grant" })
    expect(await exchange(new URLSearchParams({ grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: "https://chatgpt.com/x" }))).toMatchObject({ error: "invalid_grant" })
    // a code, a refresh token or a web session token is not an access token
    expect(await verifyAccessToken(code)).toBeUndefined()
    expect(await verifyAccessToken(await createSessionToken())).toBeUndefined()
    const ok = await exchange(new URLSearchParams({ grant_type: "authorization_code", code, code_verifier: verifier }))
    if ("refresh_token" in ok) expect(await verifyAccessToken(ok.refresh_token)).toBeUndefined()
    expect(await exchange(new URLSearchParams({ grant_type: "refresh_token", refresh_token: code }))).toMatchObject({ error: "invalid_grant" })
  })
})

describe("email binding", () => {
  it("cuts access the moment the email leaves the allowlist", async () => {
    const { code } = await codeFor()
    const res = await exchange(new URLSearchParams({ grant_type: "authorization_code", code, code_verifier: verifier }))
    if (!("access_token" in res)) throw new Error("no token")
    expect(await verifyAccessToken(res.access_token)).toMatchObject({ extra: { email: ME } })
    const saved = process.env.MCP_ALLOWED_EMAILS
    process.env.MCP_ALLOWED_EMAILS = "other@example.com"
    expect(await verifyAccessToken(res.access_token)).toBeUndefined()
    expect(await exchange(new URLSearchParams({ grant_type: "refresh_token", refresh_token: res.refresh_token }))).toMatchObject({ error: "invalid_grant" })
    process.env.MCP_ALLOWED_EMAILS = saved
  })

  it("never accepts a code for an email that isn't allowed", async () => {
    const client = (await registerClient({ redirect_uris: [CLAUDE] }))!
    const code = await issueCode({ clientId: client.clientId, redirectUri: CLAUDE, codeChallenge: challenge }, "stranger@gmail.com")
    expect(await exchange(new URLSearchParams({ grant_type: "authorization_code", code, code_verifier: verifier }))).toMatchObject({ error: "invalid_grant" })
  })

  it("rejects tokens from the old household-password flow", async () => {
    const old = await new SignJWT({ client_id: "x", scope: "finance:read" })
      .setProtectedHeader({ alg: "HS256" })
      .setAudience("balance-mcp-access")
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode(process.env.SESSION_SECRET))
    expect(await verifyAccessToken(old)).toBeUndefined()
  })
})
