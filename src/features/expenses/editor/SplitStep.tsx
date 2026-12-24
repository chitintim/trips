import { useState } from 'react'
import { Chip, Input, Button, Icon, Row, UserAvatar } from '../../../components/ui'
import { useStayPut } from '../../../components/ui/useStayPut'
import { computeSplits, validateSplitSum, computeNightsWeightSplitEntries, defaultEntriesForSplitMode } from './computeSplits'
import { formatMoney } from '../lib/formatMoney'
import { splitGap, draftAmountMajor } from './expenseFormLogic'
import { splitLocked } from './editorState'
import { stepShares, sharesShown } from './whoWasThere'
import { WhichAmount } from './WhichAmount'
import type { AnswerId, Question } from './readCurrency'
import { groupedAmount } from '../components/groupedAmount'
import { decimalOr } from '../../../lib/money/parseMoneyInput'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import type { TimelineEvent } from '../../../types'
import type { ExpenseWizardDraft, SplitEntry } from './wizardState'
import type { SplitMode } from '../types'

export interface SplitStepProps {
  draft: ExpenseWizardDraft
  onChange: (patch: Partial<ExpenseWizardDraft>) => void
  participants: ParticipantWithUser[]
  timelineEvents: TimelineEvent[]
  tripStartDate: string
  tripEndDate: string
  onGoToItemized: () => void
  onReadAs: (text: string, userId: string, then?: { id: AnswerId; agreed?: string }) => void
  /** The currency question as it would stand after a reading is taken. */
  afterRead?: (text: string, userId: string) => Question | null
  /** The currency question is open: its answers come first. */
  asked?: boolean
  /** Edit mode only: signals that the CURRENT record already has itemized data, so switching away needs the claims guard below. */
  existingItemizedInfo?: { lineItemCount: number; claimCount: number }
  /** Called instead of switching when the user tries to leave itemized mode but items have already been claimed. */
  onItemizedSwitchBlocked?: () => void
}

const SPLIT_MODE_OPTIONS: Array<{ value: SplitMode; label: string }> = [
  { value: 'equal', label: 'Equal' },
  { value: 'custom', label: 'Custom' },
  { value: 'percentage', label: '%' },
  { value: 'shares', label: 'Shares' },
]

/** One person's amount in a custom split: at least 112px, grouped once it is left. */
function SplitAmount({ label, currency, value, onChange }: { label: string; currency: string; value: string; onChange: (value: string) => void }) {
  const [left, setLeft] = useState(false)
  return (
    <div className="ml-auto max-w-full">
      <Input
        aria-label={label}
        inputMode="decimal"
        value={left ? groupedAmount(value, currency) : value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => setLeft(false)}
        onBlur={() => setLeft(true)}
        className="!w-36 max-w-full"
        fullWidth={false}
        leftAddon={currency}
      />
    </div>
  )
}

/**
 * Split step (plan §10 #2): Equal / Custom / Percentage / Shares (with
 * weight steppers, "couples count 2x") / Itemized. Accommodation-category
 * expenses get a one-tap "weight by nights present" button that pre-fills
 * Shares mode from each tagged participant's timeline arrival/departure.
 */
export function SplitStep({
  draft,
  onChange,
  participants,
  timelineEvents,
  tripStartDate,
  tripEndDate,
  onGoToItemized,
  onReadAs,
  afterRead,
  asked,
  existingItemizedInfo,
  onItemizedSwitchBlocked,
}: SplitStepProps) {
  const activeParticipants = participants.filter((p) => draft.participantIds.includes(p.user_id))
  const stayPut = useStayPut()
  const amountMajor = draftAmountMajor(draft)
  const locked = splitLocked(draft, existingItemizedInfo?.claimCount ?? 0)

  const updateEntry = (userId: string, value: string) => {
    const next = draft.splitEntries.some((e) => e.userId === userId)
      ? draft.splitEntries.map((e) => (e.userId === userId ? { ...e, value } : e))
      : [...draft.splitEntries, { userId, value }]
    onChange({ splitEntries: next })
  }

  // Sensible per-mode display defaults for participants with no entry yet
  // (e.g. just tagged in after a mode switch) -- mirrors computeSplits'
  // own fallback (shares defaults an unset weight to 1) so what's shown
  // always matches what would actually be charged.
  const entryValue = (userId: string): string => {
    const existing = draft.splitEntries.find((e) => e.userId === userId)?.value
    if (existing !== undefined) return existing
    if (draft.splitMode === 'percentage') return '0'
    if (draft.splitMode === 'shares') return '1'
    return ''
  }

  const handleModeChange = (mode: SplitMode) => {
    // Itemized always navigates (even if already the active mode -- e.g.
    // the user hit "Back" from the itemized screen and wants to return to
    // it); every OTHER mode is a no-op when it's already selected, so it
    // never re-derives (and thereby clobbers) the user's own in-progress
    // entries for the mode they're already on.
    if (mode === 'itemized') {
      onGoToItemized()
      return
    }
    if (mode === draft.splitMode) return
    // Leaving itemized in edit mode: refuse if items have already been
    // claimed (claims reference line items that are about to be deleted --
    // silently discarding people's claims would be a correctness bug, not
    // just an inconvenience).
    if (draft.splitMode === 'itemized' && existingItemizedInfo && existingItemizedInfo.claimCount > 0) {
      onItemizedSwitchBlocked?.()
      return
    }
    // Fresh, mode-appropriate defaults -- never carry a previous mode's (or
    // the seeded record's) raw values across semantics (e.g. percentage
    // must never inherit a leftover dollar amount).
    onChange({ splitMode: mode, splitEntries: defaultEntriesForSplitMode(mode, draft.participantIds), nightsWeightingApplied: false })
  }

  const applyNightsWeighting = () => {
    const entries: SplitEntry[] = computeNightsWeightSplitEntries(
      draft.participantIds,
      timelineEvents,
      tripStartDate,
      tripEndDate
    )
    onChange({ splitMode: 'shares', splitEntries: entries, nightsWeightingApplied: true })
  }

  const preview =
    draft.splitMode !== 'itemized'
      ? computeSplits({
          mode: draft.splitMode,
          amountMajor,
          currency: draft.currency,
          participantIds: draft.participantIds,
          entries: draft.splitEntries,
        })
      : []

  const validation =
    draft.splitMode === 'custom' || draft.splitMode === 'percentage'
      ? validateSplitSum(draft.splitMode, draft.splitEntries, draft.participantIds, amountMajor, draft.currency)
      : null

  return (
    <div className="space-y-4">
      {/* Four ways on one line; itemising is its own screen, so it is a row that says what it does. */}
      <div role="group" aria-label="How to split it">
        <div className="flex flex-wrap gap-2">
          {SPLIT_MODE_OPTIONS.map((o) => (
            <Chip key={o.value} selected={draft.splitMode === o.value} onClick={() => handleModeChange(o.value)} className="flex-auto whitespace-nowrap !px-2">
              {o.label}
            </Chip>
          ))}
        </div>
        <div className="-mx-[16px] mt-2">
          <Row title="Itemised" meta="List the items, then each person picks what they had." onClick={() => handleModeChange('itemized')} />
        </div>
      </div>

      {draft.category === 'accommodation' && (
        <div className="space-y-2">
          <Button variant="secondary" size="sm" disabled={locked} onClick={applyNightsWeighting} leftIcon={<Icon name="night" size={20} />}>
            Weight by nights present
          </Button>
          {locked && <p className="text-meta text-[var(--text-muted)]">People have picked items, so this stays split by its items.</p>}
        </div>
      )}

      {draft.nightsWeightingApplied && draft.splitMode === 'shares' && (
        <p className="text-meta text-[var(--text-muted)]">Weighted by nights present. Change the weights below if needed.</p>
      )}

      <div ref={stayPut} id="expense-split-entries" className="space-y-2 rounded-control">
        {activeParticipants.map((p) => {
          const computed = preview.find((s) => s.userId === p.user_id)
          return (
            <div key={p.user_id} data-stay="self" className="flex flex-wrap items-center gap-2">
              <UserAvatar avatarData={p.user} size="xs" alt="" />
              <span className="wrap-names text-body font-medium text-[var(--text-primary)]">
                {p.user.full_name || 'Someone'}
                {p.active === false && ' (left the trip)'}
                {draft.splitMode === 'shares' && computed && (
                  <span className="block text-meta font-normal text-[var(--text-secondary)] tabular-nums">{formatMoney(computed.amountMajor, draft.currency)}</span>
                )}
              </span>

              {draft.splitMode === 'equal' && (
                <span className="ml-auto text-body text-[var(--text-secondary)] tabular-nums">
                  {computed ? formatMoney(computed.amountMajor, draft.currency) : '—'}
                </span>
              )}

              {draft.splitMode === 'custom' && (
                <SplitAmount
                  key="box"
                  label={`Amount for ${p.user.full_name || 'Someone'}`}
                  currency={draft.currency}
                  value={entryValue(p.user_id)}
                  onChange={(value) => updateEntry(p.user_id, value)}
                />
              )}

              {draft.splitMode === 'custom' && (
                <div className="w-full">
                  {!asked && (
                    <WhichAmount
                      place="share"
                      heading={`Which amount did you mean for ${p.user.full_name || 'Someone'}?`}
                      text={entryValue(p.user_id)}
                      held={draft.splitEntries.find((e) => e.userId === p.user_id)?.money}
                      currency={draft.currency}
                      after={afterRead && ((read) => afterRead(read, p.user_id))}
                      onPick={(c) => onReadAs(c.read!, p.user_id, c.then)}
                    />
                  )}
                </div>
              )}

              {draft.splitMode === 'percentage' && (
                <Input
                  aria-label={`Percentage for ${p.user.full_name || 'Someone'}`}
                  inputMode="decimal"
                  value={entryValue(p.user_id)}
                  onChange={(e) => updateEntry(p.user_id, e.target.value)}
                  className="!w-28 ml-auto"
                  fullWidth={false}
                  rightAddon="%"
                />
              )}

              {draft.splitMode === 'shares' && (
                <div className="ml-auto flex items-center gap-2">
                  <button
                    type="button"
                    aria-label={`Fewer shares for ${p.user.full_name || 'Someone'}`}
                    onClick={() => {
                      const current = decimalOr(entryValue(p.user_id), 1, { maxDecimals: 2 }) || 1
                      updateEntry(p.user_id, String(stepShares(current, -1)))
                    }}
                    className="w-11 h-11 flex items-center justify-center rounded-control border border-[var(--border-control)] text-heading hover:bg-[var(--surface-sunken)]"
                  >
                    −
                  </button>
                  <span className="min-w-6 text-center text-body tabular-nums">
                    <span aria-hidden="true">{sharesShown(entryValue(p.user_id) || '1').text}</span>
                    <span className="sr-only">{sharesShown(entryValue(p.user_id) || '1').spoken}</span>
                  </span>
                  <button
                    type="button"
                    aria-label={`More shares for ${p.user.full_name || 'Someone'}`}
                    onClick={() => {
                      const current = decimalOr(entryValue(p.user_id), 1, { maxDecimals: 2 })
                      updateEntry(p.user_id, String(stepShares(current, 1)))
                    }}
                    className="w-11 h-11 flex items-center justify-center rounded-control border border-[var(--border-control)] text-heading hover:bg-[var(--surface-sunken)]"
                  >
                    +
                  </button>
                </div>
              )}
            </div>
          )
        })}
      </div>

      {draft.splitMode === 'shares' && <p className="text-meta text-[var(--text-muted)]">Paying for a guest as well? Give yourself 2 shares.</p>}

      {validation && !validation.isValid && (
        <p className="text-meta text-[var(--text-danger)]" role="alert">
          {splitGap(draft.splitMode as 'custom' | 'percentage', validation, draft.currency)}
        </p>
      )}
    </div>
  )
}
