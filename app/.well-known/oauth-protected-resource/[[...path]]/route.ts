import { getPublicOrigin, metadataCorsOptionsRequestHandler, protectedResourceHandler } from "mcp-handler"

import { MCP_PATH } from "@/lib/mcp/oauth"

// RFC 9728; [[...path]] also answers the path-suffixed form (/.well-known/oauth-protected-resource/api/mcp)
export function GET(req: Request) {
  const origin = getPublicOrigin(req)
  return protectedResourceHandler({ authServerUrls: [origin], resourceUrl: `${origin}${MCP_PATH}` })(req)
}

export const OPTIONS = metadataCorsOptionsRequestHandler()
