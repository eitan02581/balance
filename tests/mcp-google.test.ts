import { exportJWK, generateKeyPair, createLocalJWKSet, SignJWT, type JWK } from "jose"
import { beforeAll, describe, expect, it } from "vitest"

import { googleConfigured, isAllowedEmail, verifyGoogleIdToken } from "@/lib/mcp/google"

let keys: ReturnType<typeof createLocalJWKSet>
let sign: (claims: Record<string, unknown>, opts?: { iss?: string; aud?: string; key?: CryptoKey }) => Promise<string>
let attackerKey: CryptoKey

beforeAll(async () => {
  process.env.GOOGLE_CLIENT_ID = "client-123.apps.googleusercontent.com"
  process.env.MCP_ALLOWED_EMAILS = "me@gmail.com"
  const google = await generateKeyPair("RS256")
  attackerKey = (await generateKeyPair("RS256")).privateKey
  const jwk: JWK = { ...(await exportJWK(google.publicKey)), kid: "g1", alg: "RS256" }
  keys = createLocalJWKSet({ keys: [jwk] })
  sign = (claims, o = {}) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: "RS256", kid: "g1" })
      .setIssuer(o.iss ?? "https://accounts.google.com")
      .setAudience(o.aud ?? process.env.GOOGLE_CLIENT_ID!)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(o.key ?? google.privateKey)
})

const good = { email: "me@gmail.com", email_verified: true, nonce: "n1" }

describe("Google sign-in", () => {
  it("accepts only a verified, allowed email in a genuine Google token", async () => {
    expect(await verifyGoogleIdToken(await sign(good), "n1", keys)).toBe("me@gmail.com")
    expect(await verifyGoogleIdToken(await sign({ ...good, email: "Me@Gmail.com" }), "n1", keys)).toBe("me@gmail.com")
  })

  it("rejects other accounts, unverified emails, replays and forgeries", async () => {
    expect(await verifyGoogleIdToken(await sign({ ...good, email: "someone@gmail.com" }), "n1", keys)).toBeNull()
    expect(await verifyGoogleIdToken(await sign({ ...good, email_verified: false }), "n1", keys)).toBeNull()
    expect(await verifyGoogleIdToken(await sign(good), "other-nonce", keys)).toBeNull() // replayed from another sign-in
    expect(await verifyGoogleIdToken(await sign(good, { aud: "someone-elses-app" }), "n1", keys)).toBeNull()
    expect(await verifyGoogleIdToken(await sign(good, { iss: "https://evil.com" }), "n1", keys)).toBeNull()
    expect(await verifyGoogleIdToken(await sign(good, { key: attackerKey }), "n1", keys)).toBeNull() // not signed by Google
  })

  it("fails closed without configuration", () => {
    const saved = process.env.MCP_ALLOWED_EMAILS
    process.env.MCP_ALLOWED_EMAILS = ""
    expect(googleConfigured()).toBe(false)
    expect(isAllowedEmail("me@gmail.com")).toBe(false)
    process.env.MCP_ALLOWED_EMAILS = saved
    expect(googleConfigured()).toBe(true)
  })
})
