import type { RemovalGuardResult } from './removalGuard'
import { formatMoneyMinor } from '../../expenses/lib/formatMoney'
import { paymentWaitingFor } from '../../expenses/lib/heldWords'

const list = (parts: string[]) => (parts.length < 2 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`)

/**
 * The one line under "Remove from trip" when it cannot be done (null when it can). The rules are removalGuard's and the last-organiser rule; this only says
 * which one to put right first, and for money what is still open and with whom (`rows`: that person's rows in Settle up). `firstName` is '' for yourself.
 */
export function removalReason({
  isSoleOrganizer,
  guard,
  firstName,
  currency,
  rows,
}: {
  isSoleOrganizer: boolean
  guard: RemovalGuardResult
  firstName: string
  currency: string
  rows: ReadonlyArray<{ name: string; minor: number }>
}): string | null {
  if (isSoleOrganizer) return 'Make someone else an organiser first.'
  if (guard.loading) return 'Checking the balance…'
  const money = (minor: number) => formatMoneyMinor(minor, currency)
  if (guard.hasBalance) {
    if (guard.held) {
      const waiting = `${paymentWaitingFor(firstName || 'you', guard.heldDisputed)}.`
      return !firstName || guard.heldDisputed ? waiting : `${waiting} Once that's settled you can remove them.`
    }
    if (!firstName) return 'Settle up first.'
    const net = guard.netBalanceMinor ?? 0
    const owes = net < 0
    // one payment of the whole figure is said once, with who it is to
    const only = rows.length === 1 && rows[0].minor === Math.abs(net) ? rows[0] : null
    const to = only ? '' : list(rows.map((r) => `${money(r.minor)} ${owes ? 'to' : 'from'} ${r.name}`))
    const open = owes ? `${firstName} still has ${money(-net)} to pay${only ? ` ${only.name}` : ''}` : `${firstName} is still due ${money(net)}${only ? ` from ${only.name}` : ''}`
    return `${open}${to ? `: ${to}` : ''}. Once that's settled you can remove them.`
  }
  if (guard.hasUnconvertedExpenses) return 'Add the missing exchange rates first.'
  if (guard.hasOpenSettlement) {
    if (!firstName) return 'Settle up first.'
    return `${firstName} has a payment that isn't finished yet. Once it's confirmed you can remove them. If the list is out of date, unfreeze and freeze again in Settle up.`
  }
  return null
}
