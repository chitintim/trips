/** Freezing: the organiser's button (and why it can't be used right now), and what the screen says while balances are frozen. */
import { Banner, Button, Card, SegmentedControl } from '../../../../components/ui'
import { DISPUTED_PAYMENT_PAUSE } from '../paymentDispute'
import { UNFREEZE_BLOCKED_BY_DUPLICATES } from '../settlementFreeze'
import { whoFreezesLine } from '../messages'

function DisputeReason({ onShow }: { onShow: () => void }) {
  return (
    <p className="text-meta text-[var(--text-muted)]" role="status">
      {DISPUTED_PAYMENT_PAUSE}{' '}
      <button type="button" className="min-h-11 font-semibold text-[var(--text-action)]" onClick={onShow}>
        Show me
      </button>
    </p>
  )
}

export function FreezeSection({
  canManageTrip,
  organiserNames,
  onAskThem,
  bare = false,
  filled,
  simplify,
  onSimplify,
  onFreeze,
  freezing,
  disabled,
  reasons,
  blockedByDisputes,
  onShowDisputed,
}: {
  canManageTrip: boolean
  organiserNames: ReadonlyArray<string>
  /** Writes the message to an organiser. */
  onAskThem: () => void
  /** Inside the closing card: no box of its own. */
  bare?: boolean
  filled: boolean
  simplify: boolean
  onSimplify: (on: boolean) => void
  onFreeze: () => void
  freezing: boolean
  disabled: boolean
  reasons: (string | null)[]
  blockedByDisputes: boolean
  onShowDisputed: () => void
}) {
  const Box = bare ? 'div' : Card
  return (
    <Box className="space-y-3">
      {canManageTrip ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-body text-[var(--text-primary)]">Fewest payments</span>
            <SegmentedControl
              aria-label="Fewest payments"
              value={simplify ? 'on' : 'off'}
              onChange={(v) => onSimplify(v === 'on')}
              options={[
                { value: 'on', label: 'On' },
                { value: 'off', label: 'Off' },
              ]}
            />
          </div>
          <p className="text-meta text-[var(--text-muted)]">Fewer transfers. Nobody&apos;s total changes.</p>
          <Button fullWidth variant={filled ? 'primary' : 'secondary'} onClick={onFreeze} disabled={disabled || freezing} isLoading={freezing}>
            Freeze balances
          </Button>
        </>
      ) : (
        <div className="space-y-1">
          <p className="text-meta text-[var(--text-muted)]">{whoFreezesLine(organiserNames)}</p>
          <Button variant="quiet" onClick={onAskThem}>
            Ask them
          </Button>
        </div>
      )}
      {reasons.map(
        (reason) =>
          reason && (
            <p key={reason} className="text-meta text-[var(--text-muted)]" role="status">
              {reason}
            </p>
          )
      )}
      {blockedByDisputes && <DisputeReason onShow={onShowDisputed} />}
    </Box>
  )
}

export function FrozenSection({
  archived,
  canManageTrip,
  askOrganisers,
  onUnfreeze,
  unfreezing,
  blockedByDuplicates,
  blockedByDisputes,
  onShowDisputed,
  settleAll,
}: {
  archived: boolean
  canManageTrip: boolean
  askOrganisers: string
  onUnfreeze: () => void
  unfreezing: boolean
  blockedByDuplicates: boolean
  blockedByDisputes: boolean
  onShowDisputed: () => void
  /** Opens "Mark everything as settled"; null when it is not offered. */
  settleAll: (() => void) | null
}) {
  return (
    <div className="space-y-2">
      <Banner title="Balances frozen">
        {archived ? 'These are the payments listed when balances were frozen.' : 'Totals are locked. An organiser can unlock them, and everybody can see that they did.'}
        {!canManageTrip && !archived && <span className="block text-[var(--text-muted)]">{askOrganisers} to unfreeze</span>}
      </Banner>
      {canManageTrip && !archived && <p className="text-meta text-[var(--text-muted)]">Before unfreezing: payments already made stay. New amounts may differ.</p>}
      {canManageTrip && (
        <div className="flex flex-wrap gap-2">
          {settleAll && (
            <Button variant="secondary" disabled={blockedByDuplicates} onClick={settleAll}>
              Mark everything as settled…
            </Button>
          )}
          <Button variant="quiet" onClick={onUnfreeze} disabled={unfreezing || blockedByDuplicates || blockedByDisputes} isLoading={unfreezing}>
            Unfreeze
          </Button>
        </div>
      )}
      {canManageTrip && blockedByDuplicates && (
        <p className="text-meta text-[var(--text-muted)]" role="status">
          {UNFREEZE_BLOCKED_BY_DUPLICATES}
          {settleAll && ' Sort out the payments recorded twice first (see the notice below).'}
        </p>
      )}
      {canManageTrip && blockedByDisputes && <DisputeReason onShow={onShowDisputed} />}
    </div>
  )
}
