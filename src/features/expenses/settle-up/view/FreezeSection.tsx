/** Freezing: the organiser's button (and why it can't be used right now), and what the screen says while balances are frozen. */
import type { PayPermit } from '../../../../lib/money/payGate'
import { Banner, Button, Card, Note } from '../../../../components/ui'
import { DISPUTED_PAYMENT_PAUSE } from '../paymentDispute'
import { unfreezeBlockedByLookAlikes } from '../settlementFreeze'
import { whoFreezesLine } from '../messages'

/** The last of the reasons there are, said by the button itself (142 2.3). */
function blockedBy(reasons: (string | null)[], disputes: boolean, onShowDisputed: () => void, duplicates?: { onShow: () => void } | null) {
  if (duplicates) return { text: reasons.filter(Boolean).join(' '), action: { label: 'Show me', onClick: duplicates.onShow } }
  if (disputes) return { text: [...reasons.filter(Boolean), DISPUTED_PAYMENT_PAUSE].join(' '), action: { label: 'Show me', onClick: onShowDisputed } }
  const text = reasons.filter(Boolean).join(' ')
  return text ? { text } : null
}

export function FreezeSection({
  canManageTrip,
  organiserNames,
  onAskThem,
  bare = false,
  readerPays,
  filled,
  onFreeze,
  freezing,
  disabled,
  reasons,
  blockedByDisputes,
  onShowDisputed,
  onShowDuplicates,
}: {
  canManageTrip: boolean
  organiserNames: ReadonlyArray<string>
  /** Writes the message to an organiser. */
  onAskThem: () => void
  /** Inside the closing card: no box of its own. */
  bare?: boolean
  /** The reader's "yes" from the gate: only then are they told they can pay before the freeze. */
  readerPays: PayPermit | null
  filled: boolean
  onFreeze: () => void
  freezing: boolean
  /** There is nothing to freeze, or something below stands in the way. */
  disabled: boolean
  reasons: (string | null)[]
  blockedByDisputes: boolean
  onShowDisputed: () => void
  /** Two payments look the same: the reason has a "Show me". */
  onShowDuplicates?: (() => void) | null
}) {
  const Box = bare ? 'div' : Card
  const blocked = blockedBy(reasons, blockedByDisputes, onShowDisputed, onShowDuplicates ? { onShow: onShowDuplicates } : null)
  return (
    <Box className="space-y-3">
      {canManageTrip ? (
        <div className="space-y-2">
          <Button fullWidth variant={filled ? 'primary' : 'secondary'} onClick={onFreeze} blocked={blocked} write disabled={disabled || freezing} isLoading={freezing} aria-haspopup="dialog">
            Freeze balances
          </Button>
          <Note>While they&apos;re frozen nobody can add or change an expense, so the amounts stay put while people pay. You can unfreeze any time.</Note>
        </div>
      ) : (
        <div className="space-y-2">
          <Note>{whoFreezesLine(organiserNames, readerPays)}</Note>
          <Button variant="quiet" onClick={onAskThem}>
            Ask them
          </Button>
        </div>
      )}
    </Box>
  )
}

export function FrozenSection({
  archived,
  plain = false,
  canManageTrip,
  organiserNames,
  onUnfreeze,
  unfreezing,
  blockedByDuplicates,
  blockedByDisputes,
  onShowDisputed,
  settleAll,
}: {
  archived: boolean
  /** Nobody is paying, or the amounts have changed: the line about people paying is left out. */
  plain?: boolean
  canManageTrip: boolean
  /** The other organisers, to ask: "Olivia", "Olivia or Marcus". */
  organiserNames: ReadonlyArray<string>
  onUnfreeze: () => void
  unfreezing: boolean
  /** The size of the look-alike group in the way; 0 when none. */
  blockedByDuplicates: number
  blockedByDisputes: boolean
  onShowDisputed: () => void
  /** Opens "Mark everything as settled"; null when it is not offered. */
  settleAll: (() => void) | null
}) {
  const names = organiserNames.filter(Boolean)
  const ask = names.length === 0 ? 'an organiser' : names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`
  const twice = blockedByDuplicates ? { text: unfreezeBlockedByLookAlikes(blockedByDuplicates) } : null
  return (
    <div className="space-y-2">
      <div data-focus="frozen">
        <Banner title="Balances are frozen">
          {archived ? 'These are the payments listed when balances were frozen.' : plain ? 'Nobody can add or change an expense.' : 'Nobody can add or change an expense, so the amounts stay put while people pay.'}
          {!canManageTrip && !archived && <span className="block text-[var(--text-muted)]">Something missing? Ask {ask} to unfreeze.</span>}
        </Banner>
      </div>
      {canManageTrip && !archived && <Note>If you unfreeze, payments already made stay as they are. What&apos;s left to pay may change.</Note>}
      {canManageTrip && (
        <div className="flex flex-wrap gap-2">
          {settleAll && (
            <Button variant="secondary" blocked={twice} write onClick={settleAll}>
              Mark everything as settled…
            </Button>
          )}
          <Button
            variant="quiet"
            onClick={onUnfreeze}
            write
            blocked={twice ?? (blockedByDisputes ? { text: DISPUTED_PAYMENT_PAUSE, action: { label: 'Show me', onClick: onShowDisputed } } : null)}
            disabled={unfreezing}
            isLoading={unfreezing}
          >
            Unfreeze
          </Button>
        </div>
      )}
    </div>
  )
}
