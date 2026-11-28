import { registerClient } from "@/lib/mcp/oauth"

const CORS = { "access-control-allow-origin": "*", "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "content-type, authorization" }

/** RFC 7591 dynamic client registration (public clients, PKCE). */
export async function POST(req: Request) {
  const meta = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const client = await registerClient(meta)
  if (!client) return Response.json({ error: "invalid_redirect_uri", error_description: "only Claude, ChatGPT and localhost redirect URIs are allowed" }, { status: 400, headers: CORS })
  return Response.json(
    {
      client_id: client.clientId,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: client.name,
      redirect_uris: client.redirectUris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    { status: 201, headers: CORS },
  )
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS })
}
