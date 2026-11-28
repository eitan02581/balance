"use client"

import { useFormStatus } from "react-dom"

import { Spinner } from "@/components/ui/spinner"

/** Inside a plain server-action <form>: a spinner while it submits, otherwise `children` (an icon, or nothing). */
export function PendingIcon({ children = null }: { children?: React.ReactNode }) {
  const { pending } = useFormStatus()
  return pending ? <Spinner /> : children
}
