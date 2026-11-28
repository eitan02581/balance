import { describe, expect, it } from "vitest"

import { matchesOwner, parseOwner, parseOwnerFilter } from "@/lib/owners"

describe("owner filter", () => {
  it("falls back to all for missing or unknown values", () => {
    expect(parseOwnerFilter(undefined)).toBe("all")
    expect(parseOwnerFilter("joint")).toBe("all")
    expect(parseOwnerFilter("p2")).toBe("p2")
  })

  it("shows only that person's accounts; joint and unset ones only under all", () => {
    expect(matchesOwner("p1", "p1")).toBe(true)
    expect(matchesOwner("p2", "p1")).toBe(false)
    expect(matchesOwner("joint", "p2")).toBe(false)
    expect(matchesOwner(null, "p2")).toBe(false)
    expect(matchesOwner(null, "all")).toBe(true)
  })

  it("stores only known owners", () => {
    expect(parseOwner("p2")).toBe("p2")
    expect(parseOwner("")).toBeNull()
    expect(parseOwner("toString")).toBeNull()
  })
})
