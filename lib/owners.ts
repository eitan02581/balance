/** The two partners. Set their names in NEXT_PUBLIC_PARTNER_1_NAME / NEXT_PUBLIC_PARTNER_2_NAME (inlined at build time, so redeploy after changing). */
export const OWNERS = { p1: process.env.NEXT_PUBLIC_PARTNER_1_NAME || "שותף/ה 1", p2: process.env.NEXT_PUBLIC_PARTNER_2_NAME || "שותף/ה 2", joint: "משותף" } as const
export type Owner = keyof typeof OWNERS

/** The accounts-page filter: everyone, or one person's own accounts (joint / unset ones show only under "all"). */
export const OWNER_FILTERS = ["all", "p1", "p2"] as const
export type OwnerFilter = (typeof OWNER_FILTERS)[number]

export function parseOwnerFilter(v: string | undefined): OwnerFilter {
  return OWNER_FILTERS.includes(v as OwnerFilter) ? (v as OwnerFilter) : "all"
}

export function parseOwner(v: unknown): Owner | null {
  return typeof v === "string" && Object.hasOwn(OWNERS, v) ? (v as Owner) : null
}

export function matchesOwner(owner: string | null, filter: OwnerFilter) {
  return filter === "all" || owner === filter
}
