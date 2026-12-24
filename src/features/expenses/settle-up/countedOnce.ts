import { toMinorUnits } from '../../../lib/money/minorUnits'
import { lookAlikeSentence } from '../../../lib/money/positionWords'
import type { DuplicatePaymentGroup } from './settleUpLogic'

/**
 * M42, for somebody who is not in the pair (the why line says it to the two who are). Null where it would not be true: confirmed payments are all in
 * the balances already, and a waiting one in another currency is not counted at all.
 */
export function countedOnceLine(g: DuplicatePaymentGroup, baseCurrency: string, viewerId: string | undefined, nameOf: (userId: string) => string): string | null {
  const waiting = g.rows.some((r) => r.status === 'marked_paid')
  const received = g.rows.filter((r) => r.status === 'confirmed').length
  if (!waiting || received > 1 || g.currency !== baseCurrency || g.from === viewerId || g.to === viewerId) return null
  return lookAlikeSentence({ direction: 'sent', name: nameOf(g.to), minor: toMinorUnits(g.amount, g.currency), count: g.rows.length }, g.currency)
}
