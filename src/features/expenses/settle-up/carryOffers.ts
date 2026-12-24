/**
 * What can be brought over from another trip (review 143 item 8, 140 fault B1). What is still open on the SOURCE trip is that trip's own "who pays
 * whom" list, made from its positions (lib/money/position), never from pairs of expenses: so somebody who is square there is in no offer, one
 * person's offers never come to more than they stand at, and a waiting payment is already counted. Pure.
 *
 * The database's ceiling (guard_carried_debt) on the source trip is greatest(0, least(carryable(from), position(to))), where carryable is what the
 * payer owes leaving nothing unconfirmed in their favour out of account (carryableDebts). No offer is above it, and one payer's offers never add up
 * to more than carryable(from), whoever is looking.
 *
 * Whether the database would take the carry from THIS person is answered here too (carryRefusal), never by a screen.
 */
import { minimizeTransactions } from '../../../lib/debtMinimization'
import { fromMinorUnits, toMinorUnits } from '../../../lib/money/minorUnits'
import { carryableDebts, findDuplicatePayments, positions } from '../../../lib/money/position'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Settlement, SettlementCarryover } from '../../../lib/queries/useSettlements'

export interface CarrySource {
  expenses: ExpenseWithDetails[]
  settlements: Settlement[]
  /** Into the source trip, and out of it as "moved" lines (lib/money/carried). */
  carryovers: SettlementCarryover[]
  participantIds: string[]
  baseCurrency: string
  /** The source trip's balances are frozen. */
  frozen: boolean
}

interface Owing {
  from: string
  to: string
  minor: number
}

/** Who pays whom on the source trip now, in minor units. */
function openPayments({ expenses, settlements, carryovers, participantIds, baseCurrency, frozen }: CarrySource, moved: (from: string, to: string) => boolean): Owing[] {
  const stands = positions({ expenses, settlements, participantIds, baseCurrency, carryovers, frozen })
  const listed = frozen ? settlements.filter((s) => s.status === 'suggested' && (s.currency ?? baseCurrency) === baseCurrency) : []
  if (listed.length > 0) {
    // The listed rows, each lowered to what its payer still owes and its receiver is still owed (the arithmetic of trim_carried_proposals,
    // which lets a pair that has been carried take what is left after the others).
    const left = new Map(stands)
    const order = [...listed].sort((a, b) => Number(moved(a.from_user_id, a.to_user_id)) - Number(moved(b.from_user_id, b.to_user_id)) || a.amount - b.amount || a.id.localeCompare(b.id))
    const rows = order.flatMap((r) => {
      const [from, to] = [r.from_user_id, r.to_user_id]
      const minor = Math.max(0, Math.min(toMinorUnits(r.amount, baseCurrency), -(left.get(from) ?? 0), left.get(to) ?? 0))
      left.set(from, (left.get(from) ?? 0) + minor)
      left.set(to, (left.get(to) ?? 0) - minor)
      return minor > 0 ? [{ from, to, minor }] : []
    })
    if (rows.length > 0) return rows
  }
  // by id first, so that everybody who looks is given the same list
  const people = [...stands].sort(([a], [b]) => a.localeCompare(b)).map(([userId, minor]) => ({ userId, name: userId, netBalance: fromMinorUnits(minor, baseCurrency) }))
  return minimizeTransactions(people, fromMinorUnits(1, baseCurrency)).map((t) => ({ from: t.from, to: t.to, minor: toMinorUnits(t.amount, baseCurrency) }))
}

/** Other person's id -> minor units still open between us on a SOURCE trip (above 0 = they owe me). Empty when I am square there. */
export function carryOffers(source: CarrySource, me: string): Map<string, number> {
  // A moved line is the debt turned round. The database holds one line a source trip and direction, so that pair is never offered again.
  const carried = new Set(source.carryovers.filter((c) => c.movedTo).map((c) => `${c.to_user_id}>${c.from_user_id}`))
  const moved = (from: string, to: string) => carried.has(`${from}>${to}`)
  // While two payments on the source trip look the same, what either of the two people in them owes is not yet known.
  const inDoubt = new Set(
    findDuplicatePayments(source.settlements, source.baseCurrency)
      .filter((g) => g.rows.some((r) => r.status === 'marked_paid'))
      .flatMap((g) => [g.from, g.to]),
  )
  const offers = new Map<string, number>()
  if (inDoubt.has(me)) return offers
  // What somebody owes only through money not yet confirmed is not carried: on the other trip it would be asked for. Each payer's room is used up
  // across the whole list in its order, not only my rows, so that everybody who looks is given figures that add up to no more than it.
  const room = carryableDebts(source)
  for (const p of openPayments(source, moved)) {
    if (moved(p.from, p.to) || inDoubt.has(p.from) || inDoubt.has(p.to)) continue
    const minor = Math.min(p.minor, room.get(p.from) ?? 0)
    if (minor <= 0) continue
    room.set(p.from, room.get(p.from)! - minor)
    if (p.from !== me && p.to !== me) continue
    const other = p.from === me ? p.to : p.from
    offers.set(other, (offers.get(other) ?? 0) + (p.to === me ? minor : -minor))
  }
  return offers
}

/**
 * What carrying `minor` from `from` to `to` does to the payments listed on a frozen source trip: the database's trim_carried_proposals step for step.
 * 'same' = no listed payment changes; 'changed' = one would be lowered, removed or added (takes an organiser of the source trip); 'breaks' = the list
 * could not be left covering everybody it covers now (refused from anybody, carry_breaks_list).
 */
export function listAfterCarry(source: CarrySource, from: string, to: string, minor: number): 'same' | 'changed' | 'breaks' {
  const { expenses, settlements, carryovers, participantIds, baseCurrency, frozen } = source
  const rows = settlements.filter((s) => s.status === 'suggested' && (s.currency ?? baseCurrency) === baseCurrency)
  if (!frozen || rows.length === 0) return 'same'
  // the line as the source trip counts it once it has gone: the same debt the other way round (lib/money/carried)
  const gone = { id: 'carry', trip_id: '', source_trip_id: '', from_user_id: to, to_user_id: from, amount: fromMinorUnits(minor, baseCurrency), currency: baseCurrency, movedTo: '' }
  const room = positions({ expenses, settlements, participantIds, baseCurrency, carryovers: [...carryovers, gone as unknown as SettlementCarryover], frozen })
  const add = (m: Map<string, number>, id: string, by: number) => m.set(id, (m.get(id) ?? 0) + by)
  const openNow = new Map(room)
  const openWas = new Map(room)
  add(openWas, from, -minor)
  add(openWas, to, minor)
  const touched = (r: Settlement) => [r.from_user_id, r.to_user_id].some((id) => id === from || id === to)
  const own = (r: Settlement) => r.from_user_id === from && r.to_user_id === to
  const order = [...rows].sort((a, b) => Number(touched(a)) - Number(touched(b)) || Number(own(a)) - Number(own(b)) || a.amount - b.amount || (a.id < b.id ? -1 : 1))
  let cuts = false
  for (const r of order) {
    const listed = toMinorUnits(r.amount, baseCurrency)
    let pay = listed
    if (touched(r)) {
      pay = Math.max(0, Math.min(listed, -(room.get(r.from_user_id) ?? 0), room.get(r.to_user_id) ?? 0))
      if (pay < listed) {
        if (pay <= 1) pay = 0
        cuts = true
      }
    }
    add(room, r.from_user_id, pay)
    add(room, r.to_user_id, -pay)
    add(openWas, r.from_user_id, listed)
    add(openWas, r.to_user_id, -listed)
    add(openNow, r.from_user_id, pay)
    add(openNow, r.to_user_id, -pay)
  }
  if (!cuts) return 'same'
  // what the cuts leave unlisted is listed again between the two left (biggest debt to biggest credit); only what cannot be paired counts
  const wider = (id: string) => Math.abs(openNow.get(id) ?? 0) > Math.abs(openWas.get(id) ?? 0) + 1
  const gap = [...openNow.keys()].filter(wider).map((id) => [id, (openNow.get(id) ?? 0) - (openWas.get(id) ?? 0)] as [string, number])
  for (;;) {
    const debtor = gap.filter(([, v]) => v < -1).sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1))[0]
    const creditor = gap.filter(([, v]) => v > 1).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]
    if (!debtor || !creditor) break
    const pay = Math.min(-debtor[1], creditor[1])
    debtor[1] += pay
    creditor[1] -= pay
    add(openNow, debtor[0], pay)
    add(openNow, creditor[0], -pay)
  }
  return [...openNow.keys()].some(wider) ? 'breaks' : 'changed'
}

/** Why the database would refuse a carry from this person. */
export type CarryRefusal =
  /** The source trip is archived: nothing can be taken out of it. */
  | 'source_archived'
  /** One of the two has deleted their account. */
  | 'account_deleted'
  /** The source trip is frozen, the carry changes its payment list, and the person does not organise it. */
  | 'source_frozen'
  /** The source trip is frozen and its list could not be left whole: it has to be unfrozen first. */
  | 'source_list'
  /** The person does not organise the trip it would be brought into. */
  | 'not_organiser'

export interface CarryCaller {
  /** An active organiser of the trip it would be brought into: the role the database asks, not the creator or a site admin. */
  organisesHere: boolean
  /** An active organiser of the source trip. */
  organisesSource: boolean
  sourceArchived: boolean
  /** The people whose account has been deleted. */
  deleted?: ReadonlySet<string>
}

/** Null when the database takes this carry from this person, else why not. (The target being frozen or archived hides the whole list: the screen's state.) */
export function carryRefusal(source: CarrySource, from: string, to: string, minor: number, caller: CarryCaller): CarryRefusal | null {
  if (caller.sourceArchived) return 'source_archived'
  if (caller.deleted?.has(from) || caller.deleted?.has(to)) return 'account_deleted'
  const list = listAfterCarry(source, from, to, minor)
  if (list !== 'same' && !caller.organisesSource) return 'source_frozen'
  if (list === 'breaks') return 'source_list'
  return caller.organisesHere ? null : 'not_organiser'
}

export interface CarryOffer {
  /** Above 0 = they owe me. */
  minor: number
  refused: CarryRefusal | null
}

/** carryOffers with, for each, whether the database would take it from me. */
export function carryOffersFor(source: CarrySource, me: string, caller: CarryCaller): Map<string, CarryOffer> {
  return new Map(
    [...carryOffers(source, me)].map(([other, minor]) => {
      const [from, to] = minor > 0 ? [other, me] : [me, other]
      return [other, { minor, refused: carryRefusal(source, from, to, Math.abs(minor), caller) }]
    }),
  )
}
