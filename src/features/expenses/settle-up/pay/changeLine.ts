import { deviceZone, formatInstantDay } from '../../../../lib/time'
import type { Payee } from './usePayees'

export const TRUST_LINE = 'Trips never sees or moves your money.'

const DAY_MS = 24 * 60 * 60 * 1000

/** "Sam changed how they'd like to be paid on 3 Jan 2027." `recent` (under 24 hours) earns the caution line: a taken-over account could redirect a payment. */
export function handleChangeLine(payee: Payee, payeeName: string): { text: string; recent: boolean } | null {
  if (!payee.changedAt) return null
  const verb = payee.addedAt === payee.changedAt ? 'added' : 'changed'
  const day = formatInstantDay(payee.changedAt, deviceZone(), { year: true })
  return { text: `${payeeName} ${verb} how they'd like to be paid on ${day}.`, recent: Date.now() - Date.parse(payee.changedAt) < DAY_MS }
}
