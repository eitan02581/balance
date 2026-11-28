"use client"

import { useActionState } from "react"

import { startGoogleSignIn } from "@/lib/mcp/actions"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"

export function McpConsentForm({ params }: { params: Record<string, string> }) {
  const [state, action, pending] = useActionState(startGoogleSignIn, { error: "" })
  return (
    <form action={action} className="flex flex-col gap-4">
      {Object.entries(params).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      {state.error ? <p className="text-sm text-destructive">{state.error}</p> : null}
      <Button type="submit" size="lg" disabled={pending} className="h-11 rounded-xl font-bold">
        {pending ? <><Spinner /> רגע…</> : "אישור וכניסה עם Google"}
      </Button>
    </form>
  )
}
