/** Turning a split into items: said before it is done. */
import { formatMoney } from '../lib/formatMoney'

export function toItemsWarning(shares: Array<{ user_id: string; amount: number }>, currency: string, nameOf: (id: string) => string): string | null {
  if (shares.length === 0) return null
  const each = shares.map((s) => `${nameOf(s.user_id)} ${formatMoney(Number(s.amount), currency)}`)
  const listed = each.length === 1 ? each[0] : `${each.slice(0, -1).join(', ')} and ${each[each.length - 1]}`
  return `This replaces the split (${listed}): they will owe nothing for it until they say what they had.`
}
