/**
 * Google sign-in for the MCP OAuth flow: the only way to approve a Claude / ChatGPT connection.
 * OpenID Connect with response_type=id_token (form_post): Google posts its signed ID token straight to our callback, so
 * there is no client secret to store or leak. The token must be signed by Google, addressed to our client id, carry the
 * nonce kept in this browser's cookie, and name a verified email in MCP_ALLOWED_EMAILS. Not configured → nobody gets in.
 */
import { randomBytes } from "node:crypto"
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose"

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"]
const googleKeys = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"))

export const GOOGLE_STATE_COOKIE = "mcp_google"

/** Lower-cased emails allowed to approve MCP access (comma-separated env). Empty → nobody. */
export function allowedEmails() {
  return (process.env.MCP_ALLOWED_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
}

export function isAllowedEmail(email: string | undefined | null) {
  return !!email && allowedEmails().includes(email.toLowerCase())
}

export function googleConfigured() {
  return !!(process.env.GOOGLE_CLIENT_ID && allowedEmails().length)
}

export const callbackUrl = (origin: string) => `${origin}/oauth/google/callback`

/** The Google sign-in URL, and the nonce the callback must find inside Google's ID token. */
export function googleAuthUrl(origin: string, state: string) {
  const nonce = randomBytes(16).toString("base64url")
  const url = new URL(AUTH_URL)
  url.search = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!,
    redirect_uri: callbackUrl(origin),
    response_type: "id_token",
    response_mode: "form_post",
    scope: "openid email",
    state,
    nonce,
    prompt: "select_account", // always pick the account explicitly, never a silent sign-in
  }).toString()
  return { url: url.toString(), nonce }
}

/** Google's ID token, checked: signature, issuer, audience, nonce, verified email on the allowlist. */
export async function verifyGoogleIdToken(idToken: string, nonce: string, keys: JWTVerifyGetKey = googleKeys) {
  try {
    const { payload } = await jwtVerify(idToken, keys, { issuer: GOOGLE_ISSUERS, audience: process.env.GOOGLE_CLIENT_ID! })
    const email = typeof payload.email === "string" ? payload.email.toLowerCase() : null
    if (payload.nonce !== nonce || payload.email_verified !== true || !isAllowedEmail(email)) return null
    return email
  } catch {
    return null
  }
}
