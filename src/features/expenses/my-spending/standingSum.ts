/**
 * The sum under "Where you stand" on "What you paid and owe": what was paid for the group, the share, every payment with whom (and whether it is
 * confirmed yet), what was carried between trips, and the figure they come to. The figure, its label and the rounding are Money's: nothing is
 * worked out here but the adding of payments to the same person.
 */
import type { MoneyEquation, PositionPayment } from '../../../lib/cost/moneyEquation'
import { toMinorUnits } from '../../../lib/money/minorUnits'
import { sumRows, type SumLine, type SumRow } from '../../../lib/money/positionWords'
import type { MoneyPositionView } from '../money-space/moneyPositionView'

export function standingSum(eq: MoneyEquation, view: MoneyPositionView): SumRow[] {
  const cur = eq.currency
  const minor = (v: number) => toMinorUnits(v, cur)
  // the same result row as Money's "How this adds up"
  const rowsOf = view.sums[view.sums.length - 1]?.rows ?? []
  const last = rowsOf[rowsOf.length - 1]
  if (!last) return []

  const lines: SumLine[] = [
    { key: 'paid', label: 'You paid for the group', minor: minor(eq.paid) },
    { key: 'share', label: 'Your share of everything', minor: -minor(eq.share), note: view.rows.find((r) => r.key === 'share')?.note },
  ]
  const add = (list: PositionPayment[], sign: 1 | -1, waiting: boolean, label: (p: PositionPayment) => string) => {
    const groups = new Map<string, { p: PositionPayment; minor: number }>()
    for (const p of list) {
      const key = `${p.counterpartyId}:${!!p.disputed}`
      groups.set(key, { p, minor: (groups.get(key)?.minor ?? 0) + minor(p.amount) })
    }
    for (const [key, g] of groups) lines.push({ key: `${sign}:${waiting}:${key}`, label: label(g.p), minor: sign * g.minor })
  }
  const confirmed = (list: PositionPayment[]) => list.filter((p) => p.status === 'confirmed' && p.currency === cur)
  add(confirmed(eq.sentPayments), 1, false, (p) => `You paid ${p.counterpartyName}`)
  add(confirmed(eq.receivedPayments), -1, false, (p) => `${p.counterpartyName} paid you`)
  for (const c of eq.carriedOver) {
    const youOwed = c.moved ? c.direction === 'owed_to_you' : c.direction === 'owed_by_you'
    lines.push({
      key: `carried:${c.id}`,
      label: `${c.moved ? 'Now on' : 'From'} ${c.tripLabel}: ${youOwed ? `you owed ${c.otherPartyName}` : `${c.otherPartyName} owed you`}`,
      minor: (c.direction === 'owed_to_you' ? 1 : -1) * minor(c.amount),
    })
  }
  add(eq.sentPayments.filter((p) => p.counted), 1, true, (p) =>
    p.disputed ? `You sent ${p.counterpartyName}, who says it hasn't arrived` : `You sent ${p.counterpartyName}, not confirmed yet`)
  add(eq.receivedPayments.filter((p) => p.counted), -1, true, (p) =>
    p.disputed ? `${p.counterpartyName} says they sent you. You said it hasn't arrived` : `${p.counterpartyName} says they sent you, not confirmed yet`)

  return sumRows(lines, { label: last.label, minor: minor(eq.position) }, cur)
}
