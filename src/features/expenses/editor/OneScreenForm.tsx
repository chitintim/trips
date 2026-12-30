import { useId, useState, type ReactNode } from 'react'
import { offerable } from '../../../lib/deletedMember'
import { Banner, Button, Chip, Icon, Input, Row, SheetFooter, UserAvatar, type IconName, type MissingField } from '../../../components/ui'
import { AmountCurrencyInput } from '../components/AmountCurrencyInput'
import { MoneyQuestion } from '../components/MoneyQuestion'
import { ParticipantChipRow } from '../components/ParticipantChipRow'
import { ALL_CATEGORIES, categoryIcon, categoryLabel } from '../lib/categoryStyle'
import { SplitStep } from './SplitStep'
import { WhichAmount } from './WhichAmount'
import { NOBODY_CHOSEN } from './people'
import { isAmbiguous, readHeld, askedOf } from './heldMoney'
import { getCurrencyExponent } from '../../../lib/money'
import type { AnswerId, Question } from './readCurrency'
import { FxCard } from './FxCard'
import { everyoneGoing } from './whoWasThere'
import { focusThing } from '../../../components/ui/focusThing'
import { useStayPut } from '../../../components/ui/useStayPut'
import { useHoldFocus } from '../lib/focus'
import { MINUS_ON_NEW, type MoneyBack } from './moneyBack'
import { categoryAfterTitle, validateForm, primaryButtonLabel, splitSummary, dateSummary, toggleLine, type OpenLine } from './expenseFormLogic'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import type { TimelineEvent } from '../../../types'
import type { ExpenseWizardDraft } from './wizardState'

export interface OneScreenFormProps {
  draft: ExpenseWizardDraft
  onChange: (patch: Partial<ExpenseWizardDraft>) => void
  participants: ParticipantWithUser[]
  baseCurrency: string
  /** A tap changes the currency, as the picker does: the last used and the trip's. */
  currencyChips?: string[]
  today: string
  /** The trip's day, for the exchange rate. */
  rateDay: string
  isEdit: boolean
  isSaving: boolean
  onSubmit: () => void
  onDelete?: () => void
  /** A kept expense only: take it off this phone. */
  onRemoveKept?: () => void
  timelineEvents: TimelineEvent[]
  tripStartDate: string
  tripEndDate: string
  onGoToItemized: () => void
  existingItemizedInfo?: { lineItemCount: number; claimCount: number }
  onItemizedSwitchBlocked?: () => void
  /** History rows of a saved expense (owned by the wizard). */
  historySlot?: ReactNode
  /** Receipt attach row (owned by the wizard: it holds the file). */
  receiptSlot: ReactNode
  /** Banner above the fields (scan: "Itemise · N items read" / "Just split the total"). */
  topSlot?: ReactNode
  /** "Which currency?" when the figures and the chosen currency differ; sits under the amount. */
  currencyQuestion?: ReactNode
  /** Set while that question stands: the pinned buttons say what is missing instead of saving or itemising, and a tap goes to it. */
  waiting?: MissingField | null
  /** Possible-duplicate warning text, if any. */
  duplicateNote?: string | null
  /** A receipt's items were read and nothing is chosen yet: these two are pinned at the foot in place of "Add". */
  choice?: { label: string; onItemise: () => void; onJustSplit: () => void }
  /** The way to the items once "split the total" was chosen: a row in the split part. */
  itemiseRow?: { label: string; onClick: () => void }
  currentUserId: string
  /** The person says which amount an ambiguous box means (see WhichAmount). */
  onReadAs: (text: string, userId?: string, then?: { id: AnswerId; agreed?: string }) => void
  /** The currency question as it would stand after a reading is taken. */
  afterRead?: (text: string, userId?: string) => Question | null
  /** Who paid this saved expense and has since left the trip: named, and can be chosen back. */
  formerPayer?: ParticipantWithUser
  /** Said where somebody ticked has left the trip. */
  leftNote?: ReactNode
  /** A saved expense only: lower it by what came back. `itemised`: its total belongs to the items. */
  moneyBack?: { itemised: boolean; text: string; result: MoneyBack; onChange: (text: string) => void }
  /** The rate a saved expense is stored with: shown until its date, currency, amount or rate is changed. */
  storedRate?: { currency: string; date: string; amount: number; rate: number | null }
  /** A new plain expense with no signal (or no answer): it can be written down on this phone. */
  keep?: { offline: boolean; onKeep: () => void; onTryAgain: () => void }
  notKept?: boolean
  /** The people going: listed first, and what "Everyone going" ticks. */
  goingIds?: string[]
  /** A chip naming who the last expense was split between, where that is another set. */
  lastTime?: { label: string; onUse: () => void } | null
  /** Somebody ticked who was not there on the day. */
  awayNote?: { text: string; button: string; onLeaveOut: () => void; onKeep: () => void } | null
  /** False until the trip's people have arrived: nothing saves before that. */
  peopleLoaded?: boolean
  /** Set when the total belongs to the items (an itemised receipt being edited): the amount and currency are shown but locked, with this explanation. */
  amountLockedNote?: string
  /** Set when this person may not change the money of this expense: amount, currency, rate and payer are shown but locked, with this reason. */
  moneyLockedNote?: string
}

// one-primary: the pinned "Itemise" and the pinned "Add" are the two sides of one condition, never on screen together.
/**
 * The one screen for adding or editing an expense. Amount and "What was it for?"
 * are always visible; Who paid, Split, Day and Category are rows that open in
 * place when tapped. The pinned button says what will happen, and what is missing.
 */
export function OneScreenForm(props: OneScreenFormProps) {
  const { draft, onChange, participants, baseCurrency, today, isEdit, isSaving, onSubmit, onDelete, currentUserId } = props
  const formId = useId()
  const holdFocus = useHoldFocus()
  const [touched, setTouched] = useState({ title: false, amount: false })
  const [open, setOpen] = useState<OpenLine>(null)
  const [refunding, setRefunding] = useState(false)
  // True once the person picks a category themselves (an existing expense counts as picked). The mealtime default and scan guess do not.
  const [categoryPicked, setCategoryPicked] = useState(isEdit)

  const { errors, canSubmit } = validateForm(draft, touched)
  const lockNote = props.moneyLockedNote ?? props.amountLockedNote
  const payers = props.formerPayer ? [...participants.filter((p) => p.user_id !== props.formerPayer!.user_id), props.formerPayer] : participants
  const payer = payers.find((p) => p.user_id === draft.paidBy)
  const payerName = draft.paidBy === currentUserId ? 'you' : `${payer?.user.full_name || 'someone else'}${payer?.active === false ? ' (left the trip)' : ''}`
  const activeParticipants = participants.filter((p) => draft.participantIds.includes(p.user_id))

  const onTitle = (value: string) => {
    onChange({ description: value, category: categoryAfterTitle(value, draft.category, categoryPicked) })
  }

  const toggleParticipant = (userId: string) =>
    onChange({
      participantIds: draft.participantIds.includes(userId) ? draft.participantIds.filter((id) => id !== userId) : [...draft.participantIds, userId],
    })

  // The button names the total; the share each comes to is the split row's second line.
  const [buttonLabel, each] = isEdit ? [primaryButtonLabel(draft, isEdit), undefined] : primaryButtonLabel(draft, isEdit).split(' · ')

  const full = validateForm(draft, { title: true, amount: true })
  /** No negative amounts: money back lowers the expense it belongs to. */
  const minus = !isEdit && /^\s*[-−–]/.test(draft.amount) ? MINUS_ON_NEW : undefined
  if (minus) errors.amount = full.errors.amount = minus
  const refused = props.moneyBack?.text && !props.moneyBack.itemised && 'refusal' in props.moneyBack.result ? props.moneyBack.result.refusal : null
  // The split's line is closed until it is tapped: a tap goes to the line, and once it is open to what is wrong inside it.
  const inSplit = (inside: string) => (open === 'split' ? inside : `${formId}-split`)
  const problem: MissingField | null = props.waiting
    ? props.waiting
    : refused
    ? { text: refused, field: 'expense-money-back' }
    : full.errors.amount
    ? { text: full.errors.amount, field: 'expense-amount' }
    : full.errors.title
      ? { text: full.errors.title, field: 'expense-title' }
      : full.errors.vendor
        ? { text: full.errors.vendor, field: 'expense-title' }
        : full.errors.split
          ? { text: full.errors.split, field: inSplit('expense-split-entries') }
          : full.errors.people
            ? { text: full.errors.people, field: inSplit('expense-split-people') }
            : null
  /** The trip's people have not arrived: nothing on this screen can put that right. */
  const notLoaded = props.peopleLoaded === false ? { text: NOBODY_CHOSEN } : null
  const splitProblem = errors.split ?? errors.people

  /** The focus goes to a line's own row: what was tapped is about to go (a choice made, a button that has done its job). */
  const focusLine = (key: Exclude<OpenLine, null>) => focusThing(document.getElementById(`${formId}-${key}`)?.querySelector('button'))
  /** A choice made closes its line, and the focus goes back to the row that opened it. */
  const closeLine = (key: Exclude<OpenLine, null>) => {
    focusLine(key)
    setOpen(null)
  }
  // A choice about the amount (which currency, which reading) takes its own buttons away: the focus stays with the amount.
  const stayPut = useStayPut()

  const line = (key: Exclude<OpenLine, null>, icon: IconName, value: string, body: ReactNode, meta?: string) => (
    <div id={`${formId}-${key}`} className="row-line">
      <Row
        leading={<Icon name={icon} />}
        title={value}
        meta={meta}
        onClick={() => setOpen(toggleLine(open, key))}
        aria-expanded={open === key}
        chevron={false}
        trailing={<Icon name={open === key ? 'up' : 'down'} size={20} className="text-[var(--text-muted)]" />}
      />
      {open === key && (
        <div id={`expense-line-${key}`} className="px-4 pb-4">
          {body}
        </div>
      )}
    </div>
  )

  // A number typed in another currency keeps that currency's reading. Yen and dinars ask about marks that pounds do not (and the other way round), so in
  // them the box is not asked about a second time as if it had been typed there.
  const typedElsewhere = !!draft.money && draft.money.text === draft.amount && draft.money.currency !== draft.currency && [0, 3].includes(getCurrencyExponent(draft.currency))
  const twoWaysHere = !typedElsewhere && isAmbiguous(readHeld(draft.amount, draft.currency))
  /** The amount's two readings are on the screen: they say what is wrong, so the box does not repeat it. */
  const asking = !props.currencyQuestion && !lockNote && (twoWaysHere || !!askedOf(draft.amount, draft.money, draft.currency))
  const amountBlock = (
    <div ref={stayPut} data-stay="" className="space-y-2">
      <AmountCurrencyInput
        id="expense-amount"
        large
        autoFocus={!isEdit && !draft.amount && !lockNote}
        disabled={!!lockNote}
        amount={draft.amount}
        onAmountChange={(v) => onChange({ amount: v })}
        currency={draft.currency}
        onCurrencyChange={(v) => onChange({ currency: v })}
        // Leaving an empty amount says nothing: the error would push the rows down under the finger that is tapping one (the button says it instead).
        onBlur={() => draft.amount.trim() && setTouched((t) => ({ ...t, amount: true }))}
        error={asking || props.currencyQuestion ? undefined : errors.amount}
        askId={asking ? `${formId}-which` : undefined}
        noAsk={!!props.currencyQuestion || typedElsewhere}
      />
      {!lockNote && !!props.currencyChips?.length && (
        <div className="flex flex-wrap justify-end gap-2">
          {props.currencyChips.map((code) => (
            <Chip
              key={code}
              aria-label={`Use ${code}`}
              aria-pressed={undefined}
              onClick={() => onChange({ currency: code })}
            >
              {code}
            </Chip>
          ))}
        </div>
      )}
      {/* Where the box could mean two amounts in this currency too, it offers its own two readings: one set of choices, not two. */}
      {!props.currencyQuestion && !twoWaysHere && (
        <WhichAmount
          id={`${formId}-which`}
          text={draft.amount}
          held={draft.money}
          currency={draft.currency}
          after={props.afterRead && ((read) => props.afterRead!(read))}
          onPick={(c) => props.onReadAs(c.read!, undefined, c.then)}
        />
      )}
      {props.currencyQuestion}
      {props.moneyBack &&
        (!refunding && !props.moneyBack.text ? (
          <Button type="button" variant="quiet" size="sm" className="-ml-3" onClick={() => setRefunding(true)}>
            Got some money back?
          </Button>
        ) : props.moneyBack.itemised ? (
          <p role="status" className="text-meta text-[var(--text-secondary)]">
            Change the item it belongs to.
          </p>
        ) : (
          <div className="space-y-2">
            <Input
              id="expense-money-back"
              label="How much came back?"
              inputMode="decimal"
              autoFocus
              value={props.moneyBack.text}
              onChange={(e) => props.moneyBack!.onChange(e.target.value)}
              // two readings: the question under the box, not an error
              error={refused?.startsWith('Did you mean') ? undefined : (refused ?? undefined)}
              leftAddon={draft.currency}
            />
            <MoneyQuestion text={props.moneyBack.text} currency={draft.currency} onPick={(text) => props.moneyBack!.onChange(text)} />
            {'sum' in props.moneyBack.result && (
              <p role="status" className="text-body tabular-nums text-[var(--text-primary)]">
                {props.moneyBack.result.sum}
              </p>
            )}
            <p className="text-meta text-[var(--text-muted)]">Use this when the money went back to whoever paid.</p>
          </div>
        ))}
      {props.leftNote}
      {lockNote ? (
        <p className="text-meta text-[var(--text-muted)]">{lockNote}</p>
      ) : (
        <FxCard draft={draft} onChange={onChange} today={props.rateDay} baseCurrency={baseCurrency} later={!!props.keep && !draft.fxRateOverride} stored={props.storedRate} />
      )}
      {splitProblem && open !== 'split' && (
        <p className="text-meta text-[var(--text-danger)]" role="alert">
          {splitProblem}{' '}
          <button
            type="button"
            className="min-h-11 underline"
            onClick={() => {
              focusLine('split')
              setOpen('split')
            }}
          >
            Fix it
          </button>
        </p>
      )}
    </div>
  )

  const titleBlock = (
    <div className="space-y-2">
      <Input
        id="expense-title"
        label="What was it for?"
        placeholder="e.g. Dinner at the izakaya"
        value={draft.description}
        onChange={(e) => onTitle(e.target.value)}
        onBlur={() => setTouched((t) => ({ ...t, title: true }))}
        error={errors.title}
        required
      />
      {errors.vendor && (
        <p role="alert" className="text-meta text-[var(--text-danger)]">
          {errors.vendor}
        </p>
      )}
    </div>
  )

  return (
    <form
      id={formId}
      className="space-y-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        setTouched({ title: true, amount: true })
        if (!canSubmit || isSaving || props.choice) return
        if (props.keep?.offline) props.keep.onKeep()
        else onSubmit()
      }}
    >
      {props.topSlot}
      {props.duplicateNote && (
        <Banner tone="warn" role="status">
          {props.duplicateNote}
        </Banner>
      )}

      {/* A saved expense reads title first; a new one starts at the amount. */}
      {isEdit ? titleBlock : amountBlock}
      {isEdit ? amountBlock : titleBlock}

      {props.awayNote && (
        <Banner
          role="status"
          action={
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  focusLine('split')
                  props.awayNote!.onLeaveOut()
                }}
              >
                {props.awayNote.button}
              </Button>
              <Button
                type="button"
                variant="quiet"
                size="sm"
                onClick={() => {
                  focusLine('split')
                  props.awayNote!.onKeep()
                }}
              >
                They were part of it
              </Button>
            </div>
          }
        >
          {props.awayNote.text}
        </Banner>
      )}
      <div className="-mx-[16px]">
        {line(
          'payer',
          'people',
          `Paid by ${payerName}`,
          <div role="radiogroup" aria-label="Who paid?" className="flex flex-wrap gap-2">
            {props.moneyLockedNote && <p className="w-full text-meta text-[var(--text-muted)]">{props.moneyLockedNote}</p>}
            {/* Somebody who has left is not offered as payer; one who already is stays shown. */}
            {offerable(payers.filter((p) => p.active !== false || p.user_id === draft.paidBy || p.user_id === props.formerPayer?.user_id), [draft.paidBy, props.formerPayer?.user_id ?? '']).map((p) => (
              <button
                key={p.user_id}
                type="button"
                role="radio"
                aria-checked={draft.paidBy === p.user_id}
                disabled={!!props.moneyLockedNote}
                onClick={() => {
                  onChange({ paidBy: p.user_id })
                  closeLine('payer')
                }}
                className={`flex min-h-11 items-center gap-2 pl-2 pr-3 py-1 rounded-full border text-body disabled:opacity-60 ${
                  draft.paidBy === p.user_id ? 'border-[var(--action)] bg-[var(--action-soft)]' : 'border-[var(--border-default)]'
                }`}
              >
                <UserAvatar avatarData={p.user} size="xs" alt="" />
                {p.user_id === currentUserId ? 'You' : p.user.full_name || 'Someone'}
                {p.active === false && ' (left the trip)'}
              </button>
            ))}
          </div>
        )}
        {line(
          'split',
          'swap',
          splitSummary(draft),
          <div className="space-y-4">
            <div id="expense-split-people">
              <p className="block text-meta font-semibold text-[var(--text-secondary)] mb-2">Who is it split between?</p>
              {props.goingIds && (
                <div className="-mx-[12px] mb-2 flex flex-wrap gap-2">
                  <Button type="button" variant="quiet" size="sm" onClick={() => onChange({ participantIds: everyoneGoing(props.goingIds!, draft.participantIds, participants.filter((p) => p.active !== false).map((p) => p.user_id)) })}>
                    Everyone going
                  </Button>
                  <Button type="button" variant="quiet" size="sm" onClick={() => onChange({ participantIds: [] })}>
                    Clear
                  </Button>
                </div>
              )}
              <ParticipantChipRow participants={participants} selectedUserIds={draft.participantIds} onToggle={toggleParticipant} goingIds={props.goingIds} />
              {errors.people && (
                <p className="text-meta text-[var(--text-danger)] mt-1" role="alert">
                  {errors.people}
                </p>
              )}
            </div>
            <SplitStep
              draft={draft}
              onChange={onChange}
              onReadAs={props.onReadAs}
              afterRead={props.afterRead}
              asked={!!props.currencyQuestion}
              participants={activeParticipants}
              timelineEvents={props.timelineEvents}
              tripStartDate={props.tripStartDate}
              tripEndDate={props.tripEndDate}
              onGoToItemized={props.onGoToItemized}
              existingItemizedInfo={props.existingItemizedInfo}
              onItemizedSwitchBlocked={props.onItemizedSwitchBlocked}
            />
          </div>,
          each
        )}
        {props.lastTime && (
          // 8px under the split it would replace.
          <div className="mt-2 px-4 pb-2">
            <Button type="button" variant="quiet" size="sm" className="-ml-3 max-w-full text-left" leftIcon={<Icon name="swap" size={20} />}
              onClick={() => {
                focusLine('split')
                props.lastTime!.onUse()
              }}
            >
              <span className="min-w-0 break-words">Split it like last time: {props.lastTime.label}</span>
            </Button>
          </div>
        )}
        {props.itemiseRow && (
          <div className="row-line">
            <Row leading={<Icon name="receipt" />} title={props.itemiseRow.label} onClick={props.itemiseRow.onClick} />
          </div>
        )}
        {line(
          'date',
          'plan',
          dateSummary(draft.paymentDate, today),
          <Input type="date" label="Date" value={draft.paymentDate} onChange={(e) => onChange({ paymentDate: e.target.value })} />
        )}
        {line(
          'category',
          categoryIcon(draft.category),
          categoryLabel(draft.category),
          <div role="group" aria-label="Category" className="flex flex-wrap gap-2">
            {ALL_CATEGORIES.map((c) => (
              <Chip
                key={c}
                selected={draft.category === c}
                icon={<Icon name={categoryIcon(c)} size={20} />}
                onClick={() => {
                  setCategoryPicked(true)
                  onChange({ category: c })
                  closeLine('category')
                }}
              >
                {categoryLabel(c)}
              </Chip>
            ))}
          </div>
        )}
        <div className="row-line">{props.receiptSlot}</div>
        {props.historySlot}
      </div>

      {props.onRemoveKept && (
        <Button type="button" variant="danger-quiet" fullWidth onClick={props.onRemoveKept} disabled={isSaving}>
          Remove from this phone
        </Button>
      )}
      {isEdit && onDelete && (
        <Button type="button" variant="danger-quiet" fullWidth onClick={onDelete} disabled={isSaving} write>
          Delete
        </Button>
      )}

      <SheetFooter>
        <div ref={holdFocus}>
        {props.notKept && (
          <p role="alert" className="mb-2 text-center text-body text-[var(--text-danger)]">
            This phone couldn't keep it. Write it down somewhere else.
          </p>
        )}
        {/* Always here, so that the words are read out when they arrive. */}
        <p id={`${formId}-no-answer`} role="status" className="mb-2 text-center text-body font-semibold text-[var(--text-primary)] empty:hidden">
          {props.keep && !props.keep.offline ? "We couldn't tell if that saved. Keep it on this phone? It won't be added twice." : ''}
        </p>
        {props.keep ? (
          // Nothing is queued: it is written down here, and the person adds it when there is signal.
          <div>
            <Button type="button" data-focus-next="" aria-describedby={props.keep.offline ? undefined : `${formId}-no-answer`} variant="primary" fullWidth blocked={notLoaded} missing={problem} onClick={props.keep.onKeep}>
              Keep on this phone
            </Button>
            {props.keep.offline ? (
              !problem && <p className="-mt-4 text-center text-meta text-[var(--text-muted)]">You can add it to the trip when you have signal.</p>
            ) : (
              <Button type="submit" form={formId} variant="secondary" fullWidth write isLoading={isSaving}>
                Try again
              </Button>
            )}
          </div>
        ) : props.choice ? (
          // The step's one job is to say how this is split: each way says what happens next, and both end in a saved expense.
          <div role="group" aria-label="How to split this receipt">
            <Button type="button" variant="primary" fullWidth missing={props.waiting ?? null} aria-describedby={`${formId}-items`} onClick={props.choice.onItemise}>
              {props.choice.label}
            </Button>
            <p id={`${formId}-items`} className="mb-4 mt-1 text-center text-meta text-[var(--text-muted)]">
              Opens the items for you to check and save. Then everyone picks what they had.
            </p>
            <Button type="button" variant="secondary" fullWidth aria-describedby={`${formId}-total`}
              onClick={() => {
                focusLine('split')
                props.choice!.onJustSplit()
              }}
            >
              {draft.splitMode === 'equal' ? 'Split the total equally' : 'Just split the total'}
            </Button>
            <p id={`${formId}-total`} className="mt-1 text-center text-meta text-[var(--text-muted)]">
              Stays here, split between everyone ticked. Nothing is saved until you tap Add expense.
            </p>
          </div>
        ) : (
          // "Add" comes up where "Just split the total" was: the second tap of a double tap must not save.
          <Button type="submit" form={formId} variant="primary" fullWidth write blocked={notLoaded} missing={problem} isLoading={isSaving} onClick={(e) => e.detail > 1 && e.preventDefault()}>
            {problem || notLoaded ? (isEdit ? 'Save changes' : 'Add expense') : buttonLabel}
          </Button>
        )}
        </div>
      </SheetFooter>
    </form>
  )
}
