/** Splitting expenses with other people. Pure helpers: shares are ratios of what the bank charged. */

const round2 = (n: number) => Math.round(n * 100) / 100

/** The part of a transaction that is mine (what counts in spending). */
export function myAmount(charged: number, sharedRatio: number) {
  return round2(charged * (1 - sharedRatio)) || 0 // no −0 when it is all theirs
}

/**
 * What one person owes me for a transaction. A shared refund (a credit) gives a negative amount: their part of the
 * money that came back comes off what they owe. With `mine` (my stored, rounded part) the people's shares
 * add up to exactly charged − mine, so "owed" and the drop in my spending never differ by an agora.
 */
export function owed(ratio: number, charged: number, mine?: number, sharedRatio?: number) {
  if (mine != null && sharedRatio) return round2((mine - charged) * (ratio / sharedRatio))
  return round2(ratio * -charged)
}

/** Everything that is not mine, split evenly between the people. */
export function evenShares(myRatio: number, personIds: number[]) {
  if (personIds.length === 0 || myRatio >= 1) return []
  const each = (1 - Math.max(0, myRatio)) / personIds.length
  return personIds.map((personId) => ({ personId, ratio: each }))
}

/** My typed part in ₪ as a ratio of the charge, clamped to 0..1. */
export function ratioFromMyPart(charged: number, myPart: number) {
  if (charged === 0) return 1
  return Math.min(1, Math.max(0, myPart / Math.abs(charged)))
}

export type ShareRow = { transactionId: string; personId: number; groupId: number | null; ratio: number; charged: number; mine?: number; sharedRatio?: number }
export type SettlementRow = { personId: number; groupId: number | null; amount: number }
export type Balance = { owed: number; paid: number; open: number; n: number }

/** Owed − paid back, per person and per group. Paying back extra never shows as a negative debt. */
export function openBalances(shares: ShareRow[], settlements: SettlementRow[]) {
  const acc = <K>(map: Map<K, { owed: number; paid: number; tx: Set<string> }>, key: K) => {
    let b = map.get(key)
    if (!b) map.set(key, (b = { owed: 0, paid: 0, tx: new Set() }))
    return b
  }
  const people = new Map<number, { owed: number; paid: number; tx: Set<string> }>()
  const groups = new Map<number, { owed: number; paid: number; tx: Set<string> }>()
  for (const s of shares) {
    const v = s.mine != null && s.sharedRatio ? (s.mine - s.charged) * (s.ratio / s.sharedRatio) : s.ratio * -s.charged
    const p = acc(people, s.personId)
    p.owed += v
    p.tx.add(s.transactionId)
    if (s.groupId != null) {
      const g = acc(groups, s.groupId)
      g.owed += v
      g.tx.add(s.transactionId)
    }
  }
  for (const s of settlements) {
    acc(people, s.personId).paid += s.amount
    if (s.groupId != null) acc(groups, s.groupId).paid += s.amount
  }
  const done = <K>(map: Map<K, { owed: number; paid: number; tx: Set<string> }>) =>
    new Map<K, Balance>([...map].map(([k, b]) => [k, { owed: round2(b.owed), paid: round2(b.paid), open: Math.max(0, round2(b.owed - b.paid)), n: b.tx.size }]))
  const p = done(people)
  return { people: p, groups: done(groups), total: round2([...p.values()].reduce((s, b) => s + b.open, 0)) }
}
