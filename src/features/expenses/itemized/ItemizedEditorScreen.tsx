import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { Banner, Button, Icon, Modal, SegmentedControl, SheetFooter, useToast } from '../../../components/ui'
import { fromMinorUnits } from '../../../lib/money'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import { ReceiptLightbox } from '../components/ReceiptLightbox'
import { ParticipantChipRow } from '../components/ParticipantChipRow'
import { focusOn } from '../lib/focus'
import { onTrip, nobodyChosen, NOBODY_CHOSEN } from '../editor/people'
import { LineItemEditor } from './LineItemEditor'
import { AdjustmentsPanel } from './AdjustmentsPanel'
import { buildSaveLines, describeTotalsMismatch, addGapAsService, addGapAsDiscount, validateDraftLines, draftTotalMinor, discountProblem, adjustmentProblems, ZERO_TOTAL_MESSAGE, type ItemizedDraft, type ItemizedSaveLine } from './itemizedState'
import { diffReitemise, clearedClaimsWarningText } from './reitemizeDiff'
import { formatMoneyMinor } from '../lib/formatMoney'
import { reitemizeErrorMessage } from '../editor/reitemizeRun'
import { CANNOT_CHECK } from '../editor/freshReceipt'
import { OwedList, type Owed } from '../editor/OwedList'
import { owedTitle } from '../editor/owedWords'
import { saveFailureWords } from '../editor/saveFailureWords'

export type { ItemizedSaveLine } from './itemizedState'

/** What a save would clear, for the confirm dialog. `all` = every claim on the receipt (the database function is not there yet). */
export interface ClearClaimsPreview {
  userIds: string[]
  /** People who said "That's everything" and will be asked to check again (their answer is deleted). */
  reconfirmUserIds?: string[]
  claimCount?: number
  all?: boolean
  leftoversCleared?: boolean
  /** What else changes for other people: who, and by how much. */
  /** Who owes what differently after this save. */
  owed?: Owed | null
}

export interface ItemizedSaveParams {
  lineItems: ItemizedSaveLine[]
  totalMajor: number
  participantIds: string[]
  /** The currency the line amounts are in, which is the one the screen showed them in. */
  currency: string
}

export interface ItemizedEditorScreenProps {
  /** The items, in the form's currency. They are part of the form's draft: every change goes to `onChange`. */
  items: ItemizedDraft
  /** The items as they were read, for the words "as printed". */
  printed: ItemizedDraft
  onChange: (next: ItemizedDraft) => void
  onBack: () => void
  onSave: (params: ItemizedSaveParams) => Promise<boolean>
  /** Asked at Save time on a receipt that already has items: whose claims would be cleared? Null/empty = none. Without it the editor works it out from `existingClaims` alone. */
  onPreviewClear?: (params: ItemizedSaveParams) => Promise<ClearClaimsPreview | null>
  isSaving?: boolean
  /** True when a receipt WAS parsed but came back with zero line items -- the UI must say so rather than silently showing one blank row as if nothing had been attempted (Form & Flow Standard: no dead-empty states). */
  noItemsParsedNotice?: boolean
  /** Something the form wants said at the top of this screen. */
  notice?: ReactNode
  /** Storage path of the source receipt, if any -- lets the user double-check ambiguous fields against the original image without leaving this screen (audit finding #3d). */
  receiptPath?: string | null
  /** Everyone who can be on the receipt (the trip's active participants). */
  participants: ParticipantWithUser[]
  /** Who is ticked in "Who was at this meal?". Part of the form's state: every change goes to `onParticipants`. */
  participantIds: string[]
  onParticipants: (ids: string[]) => void
  /** A person's name, for the dialog: those who have left included. */
  nameOf?: (userId: string) => string
  /** Said where somebody ticked has left the trip. */
  leftNote?: ReactNode
  /** Saved line items of the expense being re-edited (edit mode); with `existingClaims` it drives the "claims will be cleared" warning. */
  existingLineItems?: Array<{ id: string; name_original: string; quantity: number; subtotal: number; total_amount: number }>
  /** Currency the saved expense is in (a change leaves no claim unchanged). */
  existingCurrency?: string
  existingClaims?: Array<{ line_item_id: string; user_id: string; quantity_claimed: number }>
  /** Phase 2 fills this with the claim-deadline line; rendered just above the save button, nothing when undefined. */
  claimDeadlineSlot?: ReactNode
  /** Messages about the title/vendor set on the form (too long for the database); they block Save here too. */
  headerProblems?: string[]
}

/**
 * Combines the line-item editor + adjustments review panel (plan §10 #3)
 * into one screen with tabs, and computes the final per-line totals
 * (subtotal + this line's proportional share of tax/service, matching
 * the money module's exact-sum guarantee) on save. Also: a totals mismatch
 * notice with one-tap fixes, "Who was at this meal?", and a warning before a
 * save that would clear people's claims.
 */
export function ItemizedEditorScreen({
  items: draft,
  printed,
  onChange,
  onBack,
  onSave,
  onPreviewClear,
  isSaving,
  noItemsParsedNotice,
  notice,
  receiptPath,
  participants,
  participantIds,
  onParticipants,
  leftNote,
  nameOf: named,
  existingLineItems,
  existingCurrency,
  existingClaims,
  claimDeadlineSlot,
  headerProblems = [],
}: ItemizedEditorScreenProps) {
  const { showToast } = useToast()
  const [tab, setTab] = useState<'items' | 'adjustments'>('items')
  const [showReceiptLightbox, setShowReceiptLightbox] = useState(false)
  const [pendingClear, setPendingClear] = useState<ClearClaimsPreview | null>(null)
  const [checking, setChecking] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const panelId = useId()
  // Each step starts at its top, not where the last one was left.
  useEffect(() => {
    rootRef.current?.scrollIntoView?.({ block: 'start' })
  }, [tab])

  const toggleParticipant = (userId: string) => onParticipants(participantIds.includes(userId) ? participantIds.filter((id) => id !== userId) : [...participantIds, userId])

  const mismatch = useMemo(() => describeTotalsMismatch(draft), [draft])
  // Only people still on the trip can be chosen: a list with none of them would be read as everyone.
  const noOneChosen = participants.length === 0 || nobodyChosen(participantIds, participants.map((p) => p.user_id))
  const noLines = draft.lineItems.length === 0
  const problems = useMemo(() => validateDraftLines(draft), [draft])
  const zeroTotal = draftTotalMinor(draft) <= 0
  const bigDiscount = discountProblem(draft)
  const unreadable = adjustmentProblems(draft)
  const hasProblems = problems.length > 0 || unreadable.length > 0 || headerProblems.length > 0 || zeroTotal || noLines
  const hasClaimData = existingLineItems !== undefined && existingLineItems.length > 0

  // Why it cannot be saved, in the words already on the screen. What can be put right here is `missing` (a tap goes to it); the rest is `blocked`.
  const itemsProblem = noLines
    ? 'Add at least one item before you save.'
    : zeroTotal
      ? (bigDiscount ?? ZERO_TOTAL_MESSAGE)
      : problems.length > 0
        ? 'Fix the items marked above to save.'
        : (unreadable[0] ?? null)
  const missing = participants.length === 0 ? null : noOneChosen ? { text: NOBODY_CHOSEN, field: 'itemized-who' } : itemsProblem ? { text: itemsProblem, field: panelId } : null
  const elsewhere = participants.length === 0 ? NOBODY_CHOSEN : !missing ? (headerProblems[0] ?? null) : null
  const cannotSave = missing?.text ?? elsewhere

  /** The difference is taken up and its banner goes, with the button: the focus goes to the panel that now holds it. */
  const closeGap = (next: ItemizedDraft) => {
    focusOn(document.getElementById(panelId))
    onChange(next)
  }
  const goEditItems = () => {
    setTab('items')
    // Wait a tick so the items panel is mounted, then land on the first item.
    setTimeout(() => rootRef.current?.querySelector<HTMLInputElement>('input[placeholder="Item name"]')?.focus(), 0)
  }

  const nameOf = (userId: string) => {
    const p = participants.find((x) => x.user_id === userId)
    return named?.(userId) || p?.user.full_name || 'Someone'
  }
  // Whether the dialog is about claims, about people asked to check again, or only about money moving.
  const onlyMoneyMoves = !!pendingClear && !pendingClear.all && pendingClear.userIds.length === 0 && (!!pendingClear.owed?.money || !pendingClear.reconfirmUserIds?.length)

  /** Nobody's money moves and no claim goes: something happened that is worth knowing before saving. */
  const quiet = onlyMoneyMoves && !!pendingClear?.owed && !pendingClear.owed.money

  const buildParams = (): ItemizedSaveParams => {
    const { lines, totalMinor } = buildSaveLines(draft)
    // Only people still in the roster can be unticked, so drop ids the chip row cannot show.
    const chosen = onTrip(participantIds, participants.map((p) => p.user_id))
    return { lineItems: lines, totalMajor: fromMinorUnits(totalMinor, draft.currency), participantIds: chosen, currency: draft.currency }
  }

  // Every async step reports a failure on screen: nothing here may reject unseen.
  const guarded = async (fn: () => Promise<void>) => {
    setSaveError(null)
    try {
      await fn()
    } catch (err) {
      setSaveError(saveFailureWords(err))
    }
  }

  const runSave = async () => {
    // A failed save leaves the items as they are (audit #3c): the form clears its draft only once the save lands.
    await onSave(buildParams())
  }

  const handleSaveClick = () =>
    guarded(async () => {
      if (noOneChosen || hasProblems) return
      if (!hasClaimData && !onPreviewClear) return runSave()
      const params = buildParams()
      if (onPreviewClear) {
        setChecking(true)
        try {
          const preview = await onPreviewClear(params)
          if (preview && (preview.userIds.length > 0 || (preview.reconfirmUserIds?.length ?? 0) > 0 || preview.owed)) {
            setPendingClear(preview)
            return
          }
        } catch (err) {
          // The preview itself was refused (frozen, claims closed, a bad amount): say why instead of a Save tap that does nothing.
          // The form has said it itself (somebody else changed the expense).
          if ((err as { silent?: boolean }).silent) return
          const plain = (err as { plain?: boolean }).plain || (err as Error).message === CANNOT_CHECK
          showToast({ type: 'error', message: "Couldn't check this change", description: plain ? (err as Error).message : reitemizeErrorMessage(err as { hint?: string }), duration: 12000 }) // raw-error-ok: 'plain' marks our own sentence
          setSaveError(plain ? (err as Error).message : null) // raw-error-ok: 'plain' marks our own sentence
          return
        } finally {
          setChecking(false)
        }
        return runSave()
      }
      const diff = diffReitemise({
        existingLines: existingLineItems ?? [],
        existingClaims: existingClaims ?? [],
        newLines: params.lineItems,
        currency: draft.currency,
        previousCurrency: existingCurrency,
      })
      if (diff.clearedClaimCount > 0) {
        setPendingClear({ userIds: diff.clearedUserIds, claimCount: diff.clearedClaimCount })
        return
      }
      return runSave()
    })

  return (
    <div className="space-y-4" ref={rootRef}>
      {notice}
      {noItemsParsedNotice && (
        <Banner tone="warn">No line items were read from this receipt. Add them below, or go back and scan it again.</Banner>
      )}

      {draft.foldedSavingsMinor ? (
        <Banner role="status">
          The receipt listed savings of {formatMoneyMinor(draft.foldedSavingsMinor, draft.currency)}. We took them off as a discount.
        </Banner>
      ) : null}

      {receiptPath && (
        <div className="flex justify-end">
          <Button variant="quiet" size="sm" onClick={() => setShowReceiptLightbox(true)} leftIcon={<Icon name="receipt" size={20} />}>
            View receipt
          </Button>
        </div>
      )}

      {!noLines && mismatch.kind !== 'match' && (
        <Banner tone="warn" role="status">
          <p className="font-medium">{mismatch.message}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {mismatch.kind === 'short' && (
              <Button size="sm" variant="secondary" onClick={() => closeGap(addGapAsService(draft))}>
                Add {mismatch.deltaText} as service
              </Button>
            )}
            {mismatch.kind === 'over' && (
              <Button size="sm" variant="secondary" onClick={() => closeGap(addGapAsDiscount(draft))}>
                Add {mismatch.deltaText} discount
              </Button>
            )}
            <Button size="sm" variant="quiet" onClick={goEditItems}>
              Edit items
            </Button>
          </div>
        </Banner>
      )}

      <SegmentedControl
        options={[
          { value: 'items', label: 'Line items', controls: panelId },
          { value: 'adjustments', label: 'Tax & service', controls: panelId },
        ]}
        value={tab}
        onChange={setTab}
        fullWidth
      />
      <div id={panelId} role="tabpanel" aria-label={tab === 'items' ? 'Line items' : 'Tax & service'}>
        {tab === 'items' ? <LineItemEditor draft={draft} printed={printed} onChange={onChange} /> : <AdjustmentsPanel draft={draft} onChange={onChange} />}
      </div>

      <section aria-labelledby="itemized-who-heading" className="space-y-2 border-t border-[var(--border-subtle)] pt-4">
        <h3 id="itemized-who-heading" className="text-heading text-[var(--text-primary)]">
          Who was at this meal?
        </h3>
        <p className="text-meta text-[var(--text-muted)]">Untick anyone who was not there. Only these people are asked to say who had what.</p>
        <div id="itemized-who" className="rounded-control">
          <ParticipantChipRow participants={participants} selectedUserIds={participantIds} onToggle={toggleParticipant} disabled={isSaving} />
        </div>
        {leftNote}
      </section>

      {claimDeadlineSlot != null && <div data-slot="claim-deadline">{claimDeadlineSlot}</div>}

      {/* The first reason is written once, under the button; any others are listed here. */}
      {[...unreadable, ...headerProblems]
        .filter((m) => m !== cannotSave)
        .map((m) => (
          <p key={m} role="alert" className="text-meta text-[var(--text-danger)]">
            {m}
          </p>
        ))}
      {saveError && (
        <p role="alert" className="text-body text-[var(--text-danger)]">
          {saveError}
        </p>
      )}

      <SheetFooter>
        <div className="flex items-center gap-3">
          <Button variant="secondary" onClick={onBack} disabled={isSaving}>
            Back
          </Button>
          <div className="min-w-0 flex-1">
            <Button
              variant="primary"
              fullWidth
              write
              onClick={() => void handleSaveClick()}
              isLoading={isSaving || checking}
              blocked={elsewhere ? { text: elsewhere } : null}
              missing={missing}
            >
              Save, then who had what
            </Button>
          </div>
        </div>
      </SheetFooter>

      {showReceiptLightbox && receiptPath && (
        <ReceiptLightbox path={receiptPath} title="Receipt" onClose={() => setShowReceiptLightbox(false)} />
      )}

      <Modal
        isOpen={pendingClear !== null}
        onClose={() => setPendingClear(null)}
        title={pendingClear?.all ? 'Ask everybody to pick again?' : onlyMoneyMoves ? owedTitle(pendingClear?.owed ?? { money: true }) : pendingClear && pendingClear.userIds.length === 0 ? 'Ask people to check again?' : 'Ask some people to pick again?'}
        size="sm"
        showCloseButton={false}
        closeOnBackdropClick={false}
        footer={
          <div className="flex flex-col gap-2">
            <Button
              variant={quiet ? 'primary' : 'danger'}
              fullWidth
              write
              onClick={() => {
                setPendingClear(null)
                void guarded(runSave)
              }}
            >
              {pendingClear?.all ? 'Save, and they pick again' : quiet ? 'Save' : onlyMoneyMoves ? 'Save anyway' : pendingClear && pendingClear.userIds.length === 0 ? 'Save and ask them to check' : 'Save, and they pick again'}
            </Button>
            <Button variant="ghost" fullWidth onClick={() => setPendingClear(null)}>
              Keep editing
            </Button>
          </div>
        }
      >
        {pendingClear && (
          <OwedList summary={pendingClear.owed?.summary ?? []} rows={pendingClear.owed?.rows ?? []} notes={pendingClear.owed?.notes ?? []}>
            {pendingClear.userIds.length > 0 || pendingClear.all || pendingClear.reconfirmUserIds?.length ? (
              <p className="text-body text-[var(--text-secondary)]">
                {clearedClaimsWarningText(pendingClear.userIds.map(nameOf), {
                  all: pendingClear.all,
                  claimCount: pendingClear.claimCount,
                  leftoversCleared: pendingClear.leftoversCleared,
                  reconfirmCount: pendingClear.reconfirmUserIds?.length,
                })}
              </p>
            ) : null}
          </OwedList>
        )}
      </Modal>
    </div>
  )
}
