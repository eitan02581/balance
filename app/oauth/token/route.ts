import { exchange } from "@/lib/mcp/oauth"

const CORS = { "access-control-allow-origin": "*", "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "content-type, authorization" }

export async function POST(req: Request) {
  const type = req.headers.get("content-type") ?? ""
  const form = type.includes("application/json") ? new URLSearchParams((await req.json()) as Record<string, string>) : new URLSearchParams(await req.text())
  const res = await exchange(form)
  return Response.json(res, { status: "error" in res ? 400 : 200, headers: { ...CORS, "cache-control": "no-store" } })
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS })
}
