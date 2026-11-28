/**
 * A minimal OAuth 2.1 authorization server for the MCP endpoint, so Claude / ChatGPT can connect with the household password.
 * Stateless: client ids, codes and tokens are all JWTs signed with SESSION_SECRET (rotate it to revoke everything).
 * Clients register dynamically (RFC 7591) or by Client ID Metadata Document (an https client_id URL); either way only
 * Claude, ChatGPT and localhost redirect URIs are accepted, and PKCE (S256) is required.
 * The person approving must sign in with Google as an allowed email (lib/mcp/google.ts); every token carries that email
 * and is re-checked against the allowlist on each request.
 */
import { createHash } from "node:crypto"
import { SignJWT, jwtVerify, type JWTPayload } from "jose"

import { isDemo } from "@/lib/demo"
import { env } from "@/lib/env"
import { isAllowedEmail } from "@/lib/mcp/google"

export const MCP_PATH = "/api/mcp"
export const SCOPE = "finance:read"

const CODE_TTL = "5m"
const ACCESS_TTL_S = 24 * 60 * 60
const REFRESH_TTL = "90d"

// the exact OAuth callbacks of Claude and ChatGPT; any other URL could be an attacker collecting a code for your data
const REDIRECT_URIS = [
  "https://claude.ai/api/mcp/auth_callback",
  "https://claude.com/api/mcp/auth_callback",
  "https://chatgpt.com/connector_platform_oauth_redirect",
  "https://chat.openai.com/connector_platform_oauth_redirect",
]
// ChatGPT's per-connector callback: https://chatgpt.com/connector/oauth/<callback id> (one path segment, nothing else)
const CHATGPT_CALLBACK = /^https:\/\/chatgpt\.com\/connector\/oauth\/[A-Za-z0-9_-]{1,128}$/
// hosts we fetch Client ID Metadata Documents from: the real clients only, never loopback (no SSRF)
const METADATA_HOSTS = ["claude.ai", "claude.com", "chatgpt.com", "chat.openai.com"]
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"]

/** Claude / ChatGPT callbacks exactly, or a local client (MCP Inspector, Claude Code) on this machine. */
export function isAllowedRedirect(uri: string) {
  try {
    const u = new URL(uri)
    if (LOCAL_HOSTS.includes(u.hostname)) return u.protocol === "http:" || u.protocol === "https:"
    if (u.hash !== "" || u.search !== "" || u.port !== "") return false
    return REDIRECT_URIS.includes(`${u.origin}${u.pathname}`) || CHATGPT_CALLBACK.test(`${u.origin}${u.pathname}`)
  } catch {
    return false
  }
}

function isMetadataUrl(clientId: string) {
  try {
    const u = new URL(clientId)
    return u.protocol === "https:" && u.port === "" && METADATA_HOSTS.includes(u.hostname)
  } catch {
    return false
  }
}

const key = () => new TextEncoder().encode(env("SESSION_SECRET"))
// separate audiences per token kind (and per demo/real), so no token can stand in for another or for a session cookie.
// "mcp2": the Google sign-in era; everything issued under the old household-password flow is no longer accepted.
const aud = (kind: "client" | "pending" | "code" | "access" | "refresh") => `balance${isDemo() ? "-demo" : ""}-mcp2-${kind}`

async function sign(kind: Parameters<typeof aud>[0], claims: JWTPayload, ttl: string | number) {
  return new SignJWT(claims).setProtectedHeader({ alg: "HS256" }).setAudience(aud(kind)).setIssuedAt().setExpirationTime(ttl).sign(key())
}

async function verify<T>(kind: Parameters<typeof aud>[0], token: string) {
  try {
    return (await jwtVerify(token, key(), { audience: aud(kind), algorithms: ["HS256"] })).payload as JWTPayload & T
  } catch {
    return null
  }
}

/** RFC 7591 dynamic registration: the client id carries its own redirect URIs, so nothing is stored. */
export async function registerClient(meta: { redirect_uris?: unknown; client_name?: unknown }) {
  const uris = Array.isArray(meta.redirect_uris) ? meta.redirect_uris.filter((u): u is string => typeof u === "string") : []
  if (!uris.length || !uris.every(isAllowedRedirect)) return null
  const name = typeof meta.client_name === "string" ? meta.client_name.slice(0, 80) : undefined
  return { clientId: await sign("client", { redirect_uris: uris, name }, "3650d"), redirectUris: uris, name }
}

/** The client's name and allowed redirect URIs, from a registered client id or a Client ID Metadata Document URL. */
export async function resolveClient(clientId: string): Promise<{ name: string; redirectUris: string[] } | null> {
  if (clientId.startsWith("https://")) {
    // a client id URL is public (no secrets), so rejections are logged to make connection problems diagnosable
    const reject = (reason: string, extra?: unknown) => (console.warn("[mcp] client metadata rejected", { clientId, reason, extra }), null)
    if (!isMetadataUrl(clientId)) return reject("host not allowed")
    try {
      const res = await fetch(clientId, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(5000), redirect: "error" })
      if (!res.ok) return reject("fetch failed", res.status)
      const doc = (await res.json()) as { client_id?: string; client_name?: string; redirect_uris?: unknown }
      const uris = Array.isArray(doc.redirect_uris) ? doc.redirect_uris.filter((u): u is string => typeof u === "string" && isAllowedRedirect(u)) : []
      if (doc.client_id !== clientId) return reject("client_id mismatch", doc.client_id)
      if (!uris.length) return reject("no allowed redirect_uris", doc.redirect_uris)
      return { name: doc.client_name ?? new URL(clientId).hostname, redirectUris: uris }
    } catch (e) {
      return reject("fetch error", String(e))
    }
  }
  const c = await verify<{ redirect_uris: string[]; name?: string }>("client", clientId)
  return c ? { name: c.name ?? "לקוח MCP", redirectUris: c.redirect_uris.filter(isAllowedRedirect) } : null
}

export type AuthRequest = { clientId: string; redirectUri: string; codeChallenge: string; state?: string; resource?: string }

/** The approved-but-not-yet-signed-in request, carried through Google as its `state` (plus the browser-binding nonce). */
export async function signPending(r: AuthRequest, browser: string) {
  return sign("pending", { ...r, browser }, "10m")
}

export async function verifyPending(token: string) {
  return verify<AuthRequest & { browser: string }>("pending", token)
}

export async function issueCode(r: AuthRequest, email: string) {
  return sign("code", { client_id: r.clientId, redirect_uri: r.redirectUri, code_challenge: r.codeChallenge, resource: r.resource, email }, CODE_TTL)
}

const s256 = (verifier: string) => createHash("sha256").update(verifier).digest("base64url")

async function tokenPair(clientId: string, resource: string | undefined, email: string) {
  return {
    access_token: await sign("access", { client_id: clientId, scope: SCOPE, resource, email }, ACCESS_TTL_S + Math.floor(Date.now() / 1000)),
    token_type: "Bearer",
    expires_in: ACCESS_TTL_S,
    refresh_token: await sign("refresh", { client_id: clientId, resource, email }, REFRESH_TTL),
    scope: SCOPE,
  }
}

type TokenError = { error: "invalid_grant" | "invalid_request" | "unsupported_grant_type"; error_description: string }

/** POST /oauth/token for both grants. */
export async function exchange(form: URLSearchParams): Promise<Awaited<ReturnType<typeof tokenPair>> | TokenError> {
  const grant = form.get("grant_type")
  if (grant === "authorization_code") {
    const code = await verify<{ client_id: string; redirect_uri: string; code_challenge: string; resource?: string; email: string }>("code", form.get("code") ?? "")
    const verifier = form.get("code_verifier") ?? ""
    if (!code || !isAllowedEmail(code.email)) return { error: "invalid_grant", error_description: "code expired or invalid" }
    if (form.get("client_id") && form.get("client_id") !== code.client_id) return { error: "invalid_grant", error_description: "client mismatch" }
    if (form.get("redirect_uri") && form.get("redirect_uri") !== code.redirect_uri) return { error: "invalid_grant", error_description: "redirect_uri mismatch" }
    if (!verifier || s256(verifier) !== code.code_challenge) return { error: "invalid_grant", error_description: "PKCE verification failed" }
    return tokenPair(code.client_id, code.resource, code.email)
  }
  if (grant === "refresh_token") {
    const r = await verify<{ client_id: string; resource?: string; email: string }>("refresh", form.get("refresh_token") ?? "")
    if (!r || !isAllowedEmail(r.email)) return { error: "invalid_grant", error_description: "refresh token expired or invalid" }
    return tokenPair(r.client_id, r.resource, r.email)
  }
  return { error: "unsupported_grant_type", error_description: "use authorization_code or refresh_token" }
}

/** Bearer check for the MCP route (withMcpAuth's verifyToken). */
export async function verifyAccessToken(token: string | undefined) {
  if (!token) return undefined
  const t = await verify<{ client_id: string; scope: string; email: string }>("access", token)
  // re-checked every request: taking an email off MCP_ALLOWED_EMAILS cuts its access at once
  return t && isAllowedEmail(t.email) ? { token, clientId: t.client_id, scopes: t.scope.split(" "), expiresAt: t.exp, extra: { email: t.email } } : undefined
}

export function authServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: [SCOPE],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true, // RFC 9207: we return iss on every redirect
  }
}
