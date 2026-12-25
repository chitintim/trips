import { PriceByParts } from './PriceByParts'
import { tripWriteState } from '../../trip-lifecycle/lib/tripWritable'
import { useEffect, useMemo, useRef, useState, type ReactNode, useId } from 'react'
import { Badge, Button, Input, OptionCard, PriceTag, Select, SelectionAvatars, useToast, CheckRow } from '../../../components/ui'
import { scrollBehaviour } from '../../../components/ui/scrollBehaviour'
import { useAnswer, useVotes, type OptionWithSelections, type SectionWithOptions } from '../../../lib/queries/usePlanning'
import { formatMoney } from '../../../lib/money'
import { readableTitle } from '../../../lib/readableTitle'
import { useOptionPrice } from '../lib/useOptionPrice'
import { CHANGE_ANY_TIME, HOW_TO_ANSWER, TOAST_FAILED, describeAnswerError, GATE_REASON } from '../lib/answerCopy'
import { ownRowsToItems, ownTotals, recomputeOwnRow, type AnswerControlModel, type AnswerRow, type OwnRow } from '../lib/answerModel'
import { useQuestionAnswers } from '../lib/useQuestionAnswers'
import { canWithdrawSuggestion, suggestedByLabel, suggestedSourceUrl } from '../lib/suggestOption'
import { SuggestedMeta } from './SuggestionMeta'
import { TitleLink } from './TitleLink'
import type { AnswerPlan } from '../lib/answerModel'
import { speakable } from '../../../components/ui/priceTagText'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import type { Trip } from '../../../types'

export interface AnswerControlProps {
  trip: Trip
  /** The question with nested options and selections (`useSections` row). */
  section: SectionWithOptions
  /**
   * Render read-only because the question is decided/booked even though its
   * stored status is not 'completed' (QuestionCard passes this for a legacy
   * booked option on an open question).
   */
  closed?: boolean
  /**
   * Price slot for each option row. Defaults to the one price display
   * (`computeOptionPrice` + PriceTag: "≈£222 each" over "£2,000 total · 9 going · est.").
   */
  renderPrice?: (option: OptionWithSelections, section: SectionWithOptions) => ReactNode
  /** Hide the "Pick one / Pick any that work / …" line (the surface around it already says it). */
  hideInstruction?: boolean
  /** Hide the results line and per-option counts/avatars. */
  hideResults?: boolean
  /**
   * The answer flow: the options only, no summary lines under them (still read to screen readers), and an order form's own button is not the filled one
   * (the flow's "Next" is).
   */
  quiet?: boolean
  /** Called when my state flips between unanswered / answered / passed (AnswerFlow gates "Next" on this). */
  onStateChange?: (state: AnswerControlModel['myState']) => void
  /** Called after an answer was written successfully. */
  onAnswered?: (plan: AnswerPlan) => void
  /** The option that won: marked "Chosen" in its row. */
  chosenOptionId?: string | null
  /** Option to emphasise and scroll into view (the item sheet opened from this option's card). Answering is unchanged. */
  focusOptionId?: string | null
  /** The host says "Answers closed" on its own meta line, so the control does not say it again. */
  hideClosedLabel?: boolean
  className?: string
}

const FOCUSED = 'rounded-card outline-2 outline-offset-2 outline-[var(--action)]'

/**
 * The single control to answer ANY question (proposal 5.4): choose one,
 * choose any, rank, date options, and own-choice orders with variants,
 * quantities and dates. Reads everything it needs from the query cache; writes
 * through `useAnswer`. It shows your current answer, the pass button
 * ("No preference" / "None for me"), why it is disabled when it is, and the
 * results inline when the question's stored setting makes them visible.
 */
export function AnswerControl({ trip, section, closed, renderPrice, hideInstruction, hideResults, quiet = false, onStateChange, onAnswered, focusOptionId = null, chosenOptionId = null, hideClosedLabel = false, className = '' }: AnswerControlProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const { control, passesAvailable, headcount, participants, viewer } = useQuestionAnswers(trip, section, { closed })
  const { data: allVotes } = useVotes(trip.id)
  const { showToast } = useToast()
  const { answer, pendingSectionId } = useAnswer(trip.id)
  const pending = pendingSectionId === section.id
  // An archived trip shows the answers and takes none.
  const locked = !!tripWriteState(trip).readOnly

  useEffect(() => {
    onStateChange?.(control.myState)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [control.myState])

  // Bring the tapped option into view once it is rendered (no-op where scrollIntoView is missing).
  useEffect(() => {
    if (!focusOptionId) return
    const el = rootRef.current?.querySelector<HTMLElement>(`[data-option-id="${CSS.escape(focusOptionId)}"]`)
    el?.scrollIntoView?.({ block: 'nearest', behavior: scrollBehaviour() })
  }, [focusOptionId])

  const run = (action: Parameters<typeof answer>[0]['action']) => {
    answer(
      { section: closed ? { ...section, status: 'completed' } : section, action },
      {
        onSuccess: (plan) => {
          if (!plan.noop) showToast({ type: 'success', message: plan.toast })
          onAnswered?.(plan)
        },
        onError: (error) => showToast({ type: 'error', message: TOAST_FAILED, description: describeAnswerError(error) }),
      }
    )
  }

  const optionsById = useMemo(() => new Map(section.options.map((o) => [o.id, o])), [section.options])
  const priceOf = useOptionPrice(trip, section, headcount, closed)
  const price = (optionId: string): ReactNode => {
    const option = optionsById.get(optionId)
    if (!option) return null
    if (renderPrice) return renderPrice(option, section)
    const p = priceOf(option)
    return p ? <PriceByParts price={p} /> : null
  }

  // The price as it goes into the option's spoken name. A caller that draws its own price says it in its own way.
  const spokenPrice = (optionId: string): string | null => {
    const option = optionsById.get(optionId)
    if (!option || renderPrice) return null
    const p = priceOf(option)
    return p?.headline ? speakable(p.headline) : null
  }

  const voters = (ids: string[], title: string): ReactNode => {
    if (hideResults || ids.length === 0) return null
    const people = (participants ?? []) as ParticipantWithUser[]
    return (
      <div>
        <SelectionAvatars
          selections={ids.map((id) => {
            const u = people.find((p) => p.user_id === id)?.user
            return {
              id,
              user: u
                ? {
                    full_name: u.full_name ?? undefined,
                    email: u.email ?? undefined,
                    avatar_url: u.avatar_url ?? undefined,
                    avatar_data: (u.avatar_data as { emoji: string; bgColor: string } | null) ?? undefined,
                  }
                : undefined,
            }
          })}
          maxAvatars={4}
          size="sm"
          entityLabel="answered with this"
          label={`Who chose ${title} (${ids.length})`}
        />
      </div>
    )
  }

  // "Suggested by <first name>" under an option a participant suggested; the suggester can withdraw while nobody has answered with it.
  const suggestionMeta = (optionId: string): ReactNode => {
    const option = optionsById.get(optionId)
    if (!option) return null
    const label = suggestedByLabel(option, participants, viewer.userId)
    if (!label) return null
    const answered = option.selections.length > 0 || (allVotes ?? []).some((v) => v.option_id === optionId)
    const canWithdraw = canWithdrawSuggestion({ option, userId: viewer.userId, questionOpen: !closed && section.status !== 'completed', tripFinished: viewer.tripFinished || locked, answered })
    return <SuggestedMeta tripId={trip.id} optionId={optionId} label={label} canWithdraw={canWithdraw} sourceUrl={suggestedSourceUrl(option)} />
  }

  // An option whose title is only a web address is named in words (answerModel); its link is drawn under it, once.
  const titleLink = (optionId: string): ReactNode => {
    const option = optionsById.get(optionId)
    if (!option || !readableTitle(option.title).href) return null
    const source = suggestedByLabel(option, participants, viewer.userId) ? suggestedSourceUrl(option) : null
    return <TitleLink title={option.title} shownUrl={source} />
  }

  const { gate, pass } = control
  const showPass = pass.visible && passesAvailable && !(pass.disabled && !pass.active)
  const instruction = HOW_TO_ANSWER[control.mode]
  const closedLabel = hideClosedLabel ? null : gate.disabledLabel

  return (
    <div ref={rootRef} className={`space-y-3 ${className}`} data-testid="answer-control">
      {(!hideInstruction || closedLabel) && (
        <div className="flex items-center justify-between gap-2">
          {!hideInstruction ? <p className="text-body font-semibold text-[var(--text-primary)]">{instruction}</p> : <span />}
          {closedLabel && <Badge variant="neutral">{closedLabel}</Badge>}
        </div>
      )}

      {control.mode === 'own' && control.own ? (
        <OwnChoice
          model={control}
          pending={pending}
          disabled={locked || !gate.canAnswer}
          secondary={quiet}
          voters={hideResults ? undefined : voters}
          focusOptionId={focusOptionId}
          titleLink={titleLink}
          onSave={(rows) => run({ type: 'save_own', items: ownRowsToItems(rows) })}
        />
      ) : (
        <div role={control.mode === 'single' ? 'radiogroup' : 'group'} data-arrows="focus" aria-label={instruction} className="space-y-2">
          {control.rows.map((row) => {
            const who = voters(row.voterIds, row.dateLabel ?? row.title)
            const suggested = suggestionMeta(row.optionId)
            const link = titleLink(row.optionId)
            return (
              <div key={row.optionId} data-option-id={row.optionId} data-focused={focusOptionId === row.optionId ? 'true' : undefined} className={focusOptionId === row.optionId ? FOCUSED : undefined}>
                <GroupRow
                  row={locked ? { ...row, disabled: true, disabledReason: null } : row}
                  mode={control.mode}
                  hideResults={!!hideResults}
                  onPick={() => run({ type: 'pick', optionId: row.optionId })}
                  price={price(row.optionId)}
                  spokenPrice={spokenPrice(row.optionId)}
                  footer={
                    who || suggested || link || chosenOptionId === row.optionId ? (
                      <>
                        {chosenOptionId === row.optionId && <Badge variant="success">Chosen</Badge>}
                        {who}
                        {link}
                        {suggested}
                      </>
                    ) : undefined
                  }
                />
              </div>
            )
          })}
        </div>
      )}

      {!locked && showPass && (
        <OptionCard kind="none" title={pass.label} selected={pass.active} disabled={pass.disabled} onClick={() => run(pass.active ? { type: 'unpass' } : { type: 'pass' })} />
      )}
      {!locked && control.mode === 'ranked' && control.canClear && gate.canAnswer && (
        <Button variant="quiet" size="sm" onClick={() => run({ type: 'clear' })}>
          Clear my order
        </Button>
      )}

      {/* Polite live region: my current answer, then the results line. */}
      <div aria-live="polite" className="space-y-1">
        {control.mySummary && <p className={quiet ? 'sr-only' : gate.state === 'decided' ? 'text-meta text-[var(--text-muted)]' : 'text-body font-medium text-[var(--text-primary)]'}>{control.mySummary}</p>}
        {!quiet && !hideResults && control.results.leaderLabel && <p className="text-meta text-[var(--text-secondary)]">{control.results.leaderLabel}</p>}
        {!hideResults && control.results.hiddenNote && <p className="text-meta text-[var(--text-muted)]">{control.results.hiddenNote}</p>}
        {gate.reason && <p className="text-meta text-[var(--text-muted)]">{gate.reason}</p>}
        {!quiet && !locked && gate.canAnswer && control.myState !== 'unanswered' && control.mode !== 'own' && <p className="text-meta text-[var(--text-muted)]">{CHANGE_ANY_TIME}</p>}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Group choice row
// ---------------------------------------------------------------------------

const KIND = { single: 'one', any: 'many', ranked: 'rank', own: 'many' } as const

function GroupRow({ row, mode, hideResults, onPick, price, spokenPrice, footer }: { row: AnswerRow; mode: AnswerControlModel['mode']; hideResults: boolean; onPick: () => void; price: ReactNode; spokenPrice: string | null; footer?: ReactNode }) {
  const chose = !hideResults && row.countLabel ? `${row.countLabel} chose this` : null
  const second = row.dateLabel && row.title !== row.dateLabel ? row.title : null
  const locked = row.disabled && row.disabledReason === GATE_REASON.locked ? row.disabledReason : null
  const spokenName = [
    row.dateLabel ?? row.title,
    mode === 'ranked' && row.selected ? `ranked ${row.marker}` : null,
    spokenPrice,
    chose ? `chosen by ${row.voterIds.length}` : null,
  ]
    .filter(Boolean)
    .join(', ')
  return (
    <OptionCard
      label={spokenName}
      kind={KIND[mode]}
      selected={row.selected}
      rank={row.rank ?? undefined}
      disabled={row.disabled}
      onClick={onPick}
      title={
        <>
          {row.dateLabel ?? row.title}
          {mode === 'ranked' && row.selected && <span className="sr-only">, ranked {row.marker}</span>}
        </>
      }
      meta={
        second || row.description || price || chose || locked ? (
          <>
            {second && <span className="block">{second}</span>}
            {row.description && <span className="block">{row.description}</span>}
            {price}
            {chose && <span className={`block ${row.leading ? 'font-semibold' : ''}`}>{chose}</span>}
            {locked && <span className="block">{locked}</span>}
          </>
        ) : undefined
      }
      footer={footer}
    />
  )
}

// ---------------------------------------------------------------------------
// Own choice (order form with variants, quantities and dates)
// ---------------------------------------------------------------------------

function OwnChoice({
  model,
  pending,
  disabled,
  secondary,
  voters,
  focusOptionId = null,
  titleLink,
  onSave,
}: {
  model: AnswerControlModel
  pending: boolean
  disabled: boolean
  secondary: boolean
  voters?: (ids: string[], title: string) => ReactNode
  focusOptionId?: string | null
  titleLink: (optionId: string) => ReactNode
  onSave: (rows: OwnRow[]) => void
}) {
  const serverRows = model.own?.rows ?? []
  const seedKey = JSON.stringify(ownRowsToItems(serverRows))
  const [draft, setDraft] = useState<OwnRow[]>(serverRows)

  // A saved change (or another device) re-seeds the draft.
  useEffect(() => {
    setDraft(serverRows)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seedKey])

  const dirty = JSON.stringify(ownRowsToItems(draft)) !== seedKey
  const pickId = useId()
  // Where "what is missing" is put right: the first choice that can be ticked.
  const firstPick = draft.find((r) => !r.disabled)?.optionId
  const totals = ownTotals(draft)
  const update = (optionId: string, patch: Partial<Pick<OwnRow, 'checked' | 'variant' | 'quantity' | 'startDate' | 'endDate'>>) =>
    setDraft((rows) => rows.map((r) => (r.optionId === optionId ? recomputeOwnRow(r, patch) : r)))

  return (
    <div className="space-y-3">
      <div className="space-y-2">
        {draft.map((row) => (
          <div
            key={row.optionId}
            data-option-id={row.optionId}
            data-focused={focusOptionId === row.optionId ? 'true' : undefined}
            className={`space-y-3 rounded-card px-4 py-3 outline -outline-offset-1 ${row.checked ? 'bg-[var(--action-soft)] outline-2 outline-[var(--action)]' : 'outline-1 outline-[var(--border-control)]'} ${focusOptionId === row.optionId ? 'outline-2 outline-[var(--action)]' : ''}`}
          >
            <CheckRow
              id={row.optionId === firstPick ? pickId : undefined}
              type="checkbox"
              checked={row.checked}
              disabled={disabled || row.disabled}
              onChange={(checked) => update(row.optionId, { checked })}
              title={
                <span className="flex flex-wrap items-center gap-2">
                  <span className="break-words text-body font-semibold text-[var(--text-primary)]">{row.title}</span>
                  {row.perDay != null && <PriceTag text={{ headline: `${formatMoney(row.perDay, row.currency)}/day each` }} size="inline" />}
                  {row.flat != null && <PriceTag text={{ headline: `${formatMoney(row.flat, row.currency)} each` }} size="inline" />}
                  {row.countLabel && <span className="text-meta text-[var(--text-secondary)]">{row.countLabel}</span>}
                </span>
              }
              hint={row.description}
            />
            {titleLink(row.optionId)}
            {/* The faces' button reaches 8px past its picture on each side: this keeps it that far from the tick box and what follows. */}
            {!!voters && row.voterIds.length > 0 && <div className="py-1">{voters(row.voterIds, row.title)}</div>}

            {row.checked && (
              <div className="space-y-3">
                {row.variants.length > 0 && (
                  <Select
                    label="Variant"
                    value={row.variant}
                    disabled={disabled}
                    onChange={(e) => update(row.optionId, { variant: e.target.value })}
                    options={[{ value: '', label: 'Standard' }, ...row.variants.map((v) => ({ value: v, label: v }))]}
                  />
                )}
                {row.needsDates && (
                  <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
                    <Input label="From" type="date" value={row.startDate} disabled={disabled} onChange={(e) => update(row.optionId, { startDate: e.target.value })} />
                    <Input label="To" type="date" value={row.endDate} disabled={disabled} onChange={(e) => update(row.optionId, { endDate: e.target.value })} />
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-3">
                  {disabled ? (
                    // Closed question: the quantity is a fact, not a control.
                    <span className="text-body font-medium text-[var(--text-primary)]">× {row.quantity}</span>
                  ) : (
                    <>
                      <span id={`qty-${row.optionId}`} className="text-meta text-[var(--text-secondary)]">
                        Quantity
                      </span>
                      <div className="flex flex-wrap items-center gap-2" role="group" aria-labelledby={`qty-${row.optionId}`}>
                        <Button variant="secondary" size="sm" className="w-11" aria-label={`Fewer ${row.title}`} disabled={row.quantity <= 1} onClick={() => update(row.optionId, { quantity: row.quantity - 1 })}>
                          −
                        </Button>
                        <span className="w-6 text-center text-body font-medium tabular-nums text-[var(--text-primary)]" aria-live="polite">
                          {row.quantity}
                        </span>
                        <Button variant="secondary" size="sm" className="w-11" aria-label={`More ${row.title}`} onClick={() => update(row.optionId, { quantity: row.quantity + 1 })}>
                          +
                        </Button>
                      </div>
                    </>
                  )}
                  {row.pricing && row.total > 0 && <span className="ml-auto text-body font-semibold tabular-nums text-[var(--text-primary)]">{formatMoney(row.total, row.currency)}</span>}
                </div>
              </div>
            )}
          </div>
        ))}
      </div>

      {totals.totalLabel && (
        <div className="flex items-center justify-between gap-3 rounded-card bg-[var(--surface-sunken)] px-4 py-3">
          <span className="text-body font-medium text-[var(--text-primary)]">Your total</span>
          <span className="text-heading tabular-nums text-[var(--text-primary)]">{totals.totalLabel}</span>
        </div>
      )}

      {!disabled && (
        <Button
          write
          variant={secondary ? 'secondary' : 'primary'}
          fullWidth
          onClick={() => onSave(draft)}
          isLoading={pending}
          // Nothing ticked and nothing saved: say what is missing. A saved answer with nothing changed cannot be saved again (159 S4).
          missing={!dirty && !totals.hasChecked && firstPick ? { text: 'Tick what you want first.', field: pickId } : null}
          blocked={!dirty && totals.hasChecked ? { text: 'Saved. Change something to save again.' } : null}
        >
          {totals.hasChecked || !dirty ? 'Save my answer' : 'Remove my answer'}
        </Button>
      )}
    </div>
  )
}
