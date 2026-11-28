"use server"

import { randomBytes } from "node:crypto"
import { cookies, headers } from "next/headers"
import { redirect } from "next/navigation"

import { GOOGLE_STATE_COOKIE, googleAuthUrl, googleConfigured } from "@/lib/mcp/google"
import { resolveClient, signPending } from "@/lib/mcp/oauth"

/**
 * The consent button on /oauth/authorize → Google sign-in. A server action, so Next rejects cross-site posts
 * (nobody can skip the consent page). The nonce for Google's ID token stays in an httpOnly cookie bound to this browser.
 */
export async function startGoogleSignIn(_prev: { error: string }, formData: FormData) {
  const field = (k: string) => String(formData.get(k) ?? "")
  const req = { clientId: field("client_id"), redirectUri: field("redirect_uri"), codeChallenge: field("code_challenge"), state: field("state") || undefined, resource: field("resource") || undefined }
  const client = await resolveClient(req.clientId)
  if (!client || !client.redirectUris.includes(req.redirectUri) || !req.codeChallenge) return { error: "בקשת החיבור לא תקינה. התחילו את החיבור מחדש." }
  if (!googleConfigured()) return { error: "הכניסה עם Google עוד לא הוגדרה בשרת." }

  const h = await headers()
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host")}`
  const browser = randomBytes(16).toString("base64url")
  const { url, nonce } = googleAuthUrl(origin, await signPending(req, browser))
  // SameSite=None: Google posts the result back cross-site (form_post); httpOnly + Secure + 10 minutes keep it tight
  const https = origin.startsWith("https")
  ;(await cookies()).set(GOOGLE_STATE_COOKIE, JSON.stringify({ browser, nonce }), { httpOnly: true, secure: https, sameSite: https ? "none" : "lax", path: "/oauth", maxAge: 600 })
  redirect(url)
}
