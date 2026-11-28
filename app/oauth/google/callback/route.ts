import { cookies } from "next/headers"
import { getPublicOrigin } from "mcp-handler"

import { GOOGLE_STATE_COOKIE, verifyGoogleIdToken } from "@/lib/mcp/google"
import { issueCode, verifyPending } from "@/lib/mcp/oauth"

/**
 * Google posts its signed ID token here (form_post). Only a Google-signed token for our app, with this browser's nonce
 * and an allowed verified email, sends a code back to Claude / ChatGPT.
 */
export async function POST(req: Request) {
  const origin = getPublicOrigin(req)
  const form = await req.formData()
  const jar = await cookies()
  const saved = parseSaved(jar.get(GOOGLE_STATE_COOKIE)?.value)
  jar.delete({ name: GOOGLE_STATE_COOKIE, path: "/oauth" })
  const denied = (reason: string) => Response.redirect(`${origin}/oauth/denied?reason=${reason}`, 303)

  const pending = await verifyPending(String(form.get("state") ?? ""))
  if (!pending || !saved || saved.browser !== pending.browser) return denied("expired")
  const idToken = form.get("id_token")
  if (typeof idToken !== "string") return denied("cancelled")

  const email = await verifyGoogleIdToken(idToken, saved.nonce)
  if (!email) return denied("account")

  const back = new URL(pending.redirectUri)
  back.searchParams.set("code", await issueCode(pending, email))
  if (pending.state) back.searchParams.set("state", pending.state)
  back.searchParams.set("iss", origin)
  return Response.redirect(back.toString(), 303)
}

export function GET(req: Request) {
  return Response.redirect(`${getPublicOrigin(req)}/oauth/denied?reason=expired`, 303)
}

function parseSaved(v: string | undefined) {
  try {
    const p = v ? (JSON.parse(v) as { browser?: unknown; nonce?: unknown }) : null
    return p && typeof p.browser === "string" && typeof p.nonce === "string" ? { browser: p.browser, nonce: p.nonce } : null
  } catch {
    return null
  }
}
