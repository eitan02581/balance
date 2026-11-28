"use client"

import { useEffect, useLayoutEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Eye, EyeOff } from "lucide-react"

import { cn } from "@/lib/utils"
import { maskAmounts, PRIVACY_COOKIE, randomFactor } from "@/lib/privacy"

/**
 * Masks every ₪ amount in the page (portals and charts included) while privacy mode is on, and restores them when it's
 * off. Works on rendered text, so the ~200 formatILS call sites in server and client components stay untouched.
 * Masking runs in a layout effect / MutationObserver microtask, so it always lands before paint.
 */
export function usePrivacy(initial: number | null) {
  const router = useRouter()
  const [factor, setFactor] = useState(initial)
  // the server owns the factor (income → ₪10,000): follow it whenever a refresh brings a new one
  const [prevInitial, setPrevInitial] = useState(initial)
  if (initial !== prevInitial) {
    setPrevInitial(initial)
    setFactor(initial)
  }
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])

  useLayoutEffect(() => {
    if (!factor) return
    const seen = new Map<Text, { original: string; masked: string }>()
    const maskText = (node: Text) => {
      if (node.parentElement?.closest("script, style")) return // RSC payload, chart CSS
      const text = node.nodeValue ?? ""
      if (seen.get(node)?.masked === text) return
      const masked = maskAmounts(text, factor)
      if (masked === text) return
      seen.set(node, { original: text, masked })
      node.nodeValue = masked
    }
    const maskTree = (root: Node) => {
      if (root.nodeType === Node.TEXT_NODE) return maskText(root as Text)
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      while (walker.nextNode()) maskText(walker.currentNode as Text)
    }

    maskTree(document.body)
    const observer = new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === "characterData") maskText(r.target as Text)
        else r.addedNodes.forEach(maskTree)
      }
    })
    observer.observe(document.body, { subtree: true, childList: true, characterData: true })

    return () => {
      observer.disconnect()
      for (const [node, { original, masked }] of seen) if (node.nodeValue === masked) node.nodeValue = original
    }
  }, [factor])

  // on: the cookie keeps a random factor (used only when there's no income yet); the refresh brings the server's factor
  const toggle = () => {
    if (factor) {
      document.cookie = `${PRIVACY_COOKIE}=; path=/; max-age=0`
      setFactor(null)
    } else document.cookie = `${PRIVACY_COOKIE}=${randomFactor()}; path=/; max-age=31536000; samesite=lax`
    router.refresh()
  }

  // Loaded with privacy on: render the page only after mount. Masking server-rendered text before React hydrates it would
  // be a hydration mismatch (React then throws the page away), and the server HTML holds the real amounts anyway.
  return { on: factor !== null, defer: factor !== null && !mounted, toggle }
}

export function PrivacyButton({ on, toggle, compact = false }: { on: boolean; toggle: () => void; compact?: boolean }) {
  const Icon = on ? EyeOff : Eye
  const label = on ? "מצב פרטיות פעיל: הסכומים מזויפים" : "מצב פרטיות: להציג סכומים מזויפים"
  if (compact)
    return (
      <button type="button" aria-label={label} aria-pressed={on} title={label} onClick={toggle} className={cn("flex size-11 items-center justify-center rounded-xl hover:bg-white/10", on && "text-lime")}>
        <Icon className="size-5" />
      </button>
    )
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={toggle}
      className={cn(
        "flex items-center gap-3 rounded-xl px-3.5 py-3 text-[15px] font-semibold transition-colors",
        on ? "bg-lime/15 text-lime" : "text-white/75 hover:bg-white/8 hover:text-white",
      )}
    >
      <Icon className="size-5" />
      <span className="grow text-start">{on ? "מצב פרטיות פעיל" : "מצב פרטיות"}</span>
    </button>
  )
}
