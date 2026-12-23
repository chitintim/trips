/**
 * What saving a receipt's items will do to what each person owes on it, worked out before the save so it can be said.
 *
 * A copy, step for step, of what `reitemize_expense` does to the claims (20261223150000, with `_receipt_tagged` of 20261223120000 and the table split of
 * 20261126090000): shared leftovers are taken out when anything changes, claims on changed or removed lines are cleared, claims on lines whose total moved
 * follow it (largest remainder), and items shared by the whole table are split again over who is on the receipt then. The database stays the authority;
 * `supabase/tests/pglite/parts/98zzz9_editor_saves.mjs` runs both on the same receipts and fails if they ever differ.
 */
import { toMinorUnits } from '../../../lib/money'

export interface ReceiptLine {
  id: string
  name_original: string
  quantity: number
  subtotal: number
  total_amount: number
  shared_by_all?: boolean | null
}

export interface ReceiptClaim {
  line_item_id: string
  user_id: string
  quantity_claimed: number
  amount_owed: number
  leftover_quantity?: number | null
  leftover_amount?: number | null
}

export interface TripPerson {
  user_id: string
  active?: boolean | null
  confirmation_status?: string | null
  /** A deleted account: it takes no new share. */
  deleted?: boolean
}

export interface ReceiptSave {
  lines: ReceiptLine[]
  claims: ReceiptClaim[]
  currency: string
  paidBy: string
  /** The stored list; null or empty: the default people. */
  people: string[] | null
  /** Everyone with a record on the trip, those who have left included. */
  trip: TripPerson[]
  confirmationEnabled: boolean
  /** People who said "I wasn't there". */
  notThere: string[]
  next: {
    currency: string
    paidBy: string
    /** 'keep': the stored list stands. */
    people: string[] | null | 'keep'
    lines: Array<{ keepFromLineItemId: string | null; name_original: string; quantity: number; subtotal: number; total_amount: number }>
  }
}

export interface PersonChange {
  userId: string
  /** Minor units owed on this receipt now, and after the save. */
  before: number
  after: number
  /** Their own claim on a changed or removed item goes. */
  cleared: boolean
  /** A share of the leftovers of theirs is taken back. */
  leftovers: boolean
  /** Their share of an item shared by the whole table is worked out again, differently. */
  table: boolean
}

const sorted = (ids: string[] | null) => (ids && ids.length > 0 ? [...ids].sort() : null)

export function receiptEffects(save: ReceiptSave): PersonChange[] {
  return workOut(save).changes
}

/** Each person's claims on the receipt, one amount each (minor units): now, and after the save. The ledger converts claim by claim. */
export function receiptClaimParts(save: ReceiptSave): { before: Map<string, number[]>; after: Map<string, number[]> } {
  const { was, rows } = workOut(save)
  const byUser = (list: Array<{ user: string; a: number }>) => list.reduce((out, r) => out.set(r.user, [...(out.get(r.user) ?? []), r.a]), new Map<string, number[]>())
  return { before: byUser(was), after: byUser(rows) }
}

function workOut(save: ReceiptSave) {
  const { lines, currency, next } = save
  const minor = (v: number, c: string = currency) => toMinorUnits(v, c)
  const hundredths = (v: number) => Math.round(v * 100)
  type Row = { line: string; user: string; q: number; a: number; lq: number; la: number }
  let rows: Row[] = save.claims.map((c) => ({
    line: c.line_item_id, user: c.user_id, q: hundredths(c.quantity_claimed), a: minor(c.amount_owed), lq: hundredths(c.leftover_quantity ?? 0), la: minor(c.leftover_amount ?? 0),
  }))
  const was = rows.map((r) => ({ user: r.user, a: r.a }))
  const before = new Map<string, number>()
  for (const r of rows) before.set(r.user, (before.get(r.user) ?? 0) + r.a)

  const nextPeople = next.people === 'keep' ? sorted(save.people) : sorted(next.people)
  const seen = new Set<string>()
  const changed = new Set<string>()
  const moved = new Map<string, number>()
  let anyChange = false
  for (const n of next.lines) {
    const old = n.keepFromLineItemId ? lines.find((l) => l.id === n.keepFromLineItemId) : undefined
    if (!old) {
      anyChange = true
      continue
    }
    seen.add(old.id)
    const same =
      next.currency === currency && old.name_original.trim() === n.name_original.trim() && hundredths(old.quantity) === hundredths(n.quantity) &&
      minor(old.subtotal, next.currency) === minor(n.subtotal, next.currency)
    if (!same) changed.add(old.id)
    if (minor(old.total_amount, next.currency) !== minor(n.total_amount, next.currency)) {
      anyChange = true
      if (same) moved.set(old.id, minor(n.total_amount, next.currency))
    }
    if (!same) anyChange = true
  }
  const removed = new Set(lines.filter((l) => !seen.has(l.id)).map((l) => l.id))
  if (removed.size > 0) anyChange = true
  if (next.paidBy !== save.paidBy || JSON.stringify(nextPeople) !== JSON.stringify(sorted(save.people))) anyChange = true

  // 1. Shared leftovers are taken out when anything changes.
  const leftovers = new Set<string>()
  if (anyChange && rows.some((r) => r.lq > 0 || r.la > 0)) {
    for (const r of rows) if (r.lq > 0 || r.la > 0) leftovers.add(r.user)
    rows = rows.filter((r) => !((r.lq > 0 || r.la > 0) && r.q - r.lq <= 0)).map((r) => ({ ...r, q: r.q - r.lq, a: r.a - r.la, lq: 0, la: 0 }))
  }
  // 2. Claims on changed and removed lines go.
  const cleared = new Set(rows.filter((r) => (changed.has(r.line) || removed.has(r.line)) && r.q - r.lq > 0).map((r) => r.user))
  rows = rows.filter((r) => !changed.has(r.line) && !removed.has(r.line))
  // 3. Claims on unchanged lines whose total moved follow the new total.
  for (const [id, total] of moved) {
    const on = rows.filter((r) => r.line === id).sort((a, b) => (a.user < b.user ? -1 : 1))
    if (on.length === 0) continue
    const all = on.reduce((sum, r) => sum + r.q, 0)
    const whole = hundredths(lines.find((l) => l.id === id)!.quantity)
    const target = all >= whole - 1 ? total : Math.round((total * all) / whole)
    const floors = on.map((r) => Math.floor((target * r.q) / all))
    const rest = on.map((r, i) => target * r.q - floors[i] * all)
    let left = target - floors.reduce((a, b) => a + b, 0)
    const picked = on.map(() => false)
    while (left > 0) {
      let best = -1
      let most = -1
      rest.forEach((v, i) => {
        if (!picked[i] && v > most) {
          best = i
          most = v
        }
      })
      if (best < 0) break
      floors[best] += 1
      picked[best] = true
      left -= 1
    }
    on.forEach((r, i) => (r.a = floors[i]))
  }
  // 4. Items shared by the whole table are split again over who is on the receipt now.
  const table = new Set<string>()
  if (anyChange) {
    const shared = lines.filter((l) => l.shared_by_all && seen.has(l.id) && !changed.has(l.id))
    if (shared.length > 0) {
      const tagged = whoIsOn(save, nextPeople, rows, new Set(shared.map((l) => l.id)))
      for (const line of shared) {
        const k = tagged.length
        if (k === 0 || k > hundredths(line.quantity)) continue
        const total = next.lines.find((n) => n.keepFromLineItemId === line.id)!.total_amount
        const even = (whole: number) => tagged.map((_, i) => Math.floor(whole / k) + (i < whole - Math.floor(whole / k) * k ? 1 : 0))
        const qs = even(hundredths(line.quantity))
        const as = even(minor(total, next.currency))
        const was = rows.filter((r) => r.line === line.id)
        const exact = was.length === k && tagged.every((u, i) => was.some((r) => r.user === u && r.q === qs[i] && r.a === as[i] && r.lq === 0 && r.la === 0))
        if (exact) continue
        const now = tagged.map((user, i) => ({ line: line.id, user, q: qs[i], a: as[i], lq: 0, la: 0 }))
        for (const u of new Set([...was.map((r) => r.user), ...tagged])) {
          if ((was.find((r) => r.user === u)?.a ?? 0) !== (now.find((r) => r.user === u)?.a ?? 0)) table.add(u)
        }
        rows = [...rows.filter((r) => r.line !== line.id), ...now]
      }
    }
  }

  const after = new Map<string, number>()
  for (const r of rows) after.set(r.user, (after.get(r.user) ?? 0) + r.a)
  const changes: PersonChange[] = [...new Set([...before.keys(), ...after.keys(), ...cleared])]
    .map((userId) => ({ userId, before: before.get(userId) ?? 0, after: after.get(userId) ?? 0, cleared: cleared.has(userId), leftovers: leftovers.has(userId), table: table.has(userId) }))
    .filter((c) => c.before !== c.after || c.cleared || c.leftovers)
  return { changes, was, rows }
}

/** `_receipt_tagged` as it will be once the header and the claims have been written. */
function whoIsOn(save: ReceiptSave, people: string[] | null, rows: Array<{ line: string; user: string; q: number; lq: number }>, sharedLines: Set<string>): string[] {
  const record = new Map(save.trip.map((p) => [p.user_id, p]))
  const paidBy = save.next.paidBy
  const own = (u: string, ordinaryOnly: boolean) => rows.some((r) => r.user === u && r.q - r.lq > 0 && (!ordinaryOnly || !sharedLines.has(r.line)))
  const on = new Set<string>()
  if (people) {
    for (const id of people) if (record.has(id)) on.add(id)
  } else {
    const active = save.trip.filter((p) => p.active !== false)
    const going = save.confirmationEnabled ? active.filter((p) => !['declined', 'cancelled'].includes(p.confirmation_status ?? '')) : active
    const confirmed = save.confirmationEnabled && active.some((p) => p.confirmation_status === 'confirmed')
    for (const p of going) if (!confirmed || p.confirmation_status === 'confirmed') on.add(p.user_id)
    on.add(paidBy)
  }
  // Anyone with a claim of their own stays on; a table share keeps them only where there is no list.
  for (const r of rows) if (record.has(r.user) && own(r.user, !!people)) on.add(r.user)
  return [...on]
    .filter((u) => !save.notThere.includes(u) || u === paidBy || own(u, true))
    .filter((u) => !record.get(u)?.deleted || u === paidBy || rows.some((r) => r.user === u))
    .sort()
}
