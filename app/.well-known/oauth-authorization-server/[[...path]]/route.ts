import { getPublicOrigin, metadataCorsOptionsRequestHandler } from "mcp-handler"

import { authServerMetadata } from "@/lib/mcp/oauth"

// RFC 8414; [[...path]] also answers the path-suffixed form (/.well-known/oauth-authorization-server/api/mcp)
export function GET(req: Request) {
  return Response.json(authServerMetadata(getPublicOrigin(req)), { headers: { "access-control-allow-origin": "*" } })
}

export const OPTIONS = metadataCorsOptionsRequestHandler()
