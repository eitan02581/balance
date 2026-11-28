import { createMcpHandler, withMcpAuth } from "mcp-handler"

import { SCOPE, verifyAccessToken } from "@/lib/mcp/oauth"
import { INSTRUCTIONS, registerTools } from "@/lib/mcp/tools"

export const maxDuration = 60

const handler = createMcpHandler(registerTools, { serverInfo: { name: "balance", version: "1.0.0" }, instructions: INSTRUCTIONS })

// every call needs a token from /oauth (household password); no token → 401 pointing at the OAuth metadata
const authed = withMcpAuth(handler, (_req, token) => verifyAccessToken(token), { required: true, requiredScopes: [SCOPE] })

export { authed as GET, authed as POST, authed as DELETE }
