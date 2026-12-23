import { formatMoney } from '../lib/formatMoney'
import type { DuplicatePaymentGroup } from './settleUpLogic'

/**
 * "Two payments of £100.00 to Olivia look like the same one, so one is counted." Null where that would not be true: confirmed payments are all in the balances
 * already, and a waiting one in another currency is not counted at all.
 */
export function countedOnceLine(g: DuplicatePaymentGroup, baseCurrency: string, viewerId: string | undefined, nameOf: (userId: string) => string): string | null {
  const waiting = g.rows.some((r) => r.status === 'marked_paid')
  const received = g.rows.filter((r) => r.status === 'confirmed').length
  if (!waiting || received > 1 || g.currency !== baseCurrency) return null
  const many = g.rows.length === 2 ? 'Two' : String(g.rows.length)
  return `${many} payments of ${formatMoney(g.amount, g.currency)} to ${g.to === viewerId ? 'you' : nameOf(g.to)} look like the same one, so one is counted.`
}
