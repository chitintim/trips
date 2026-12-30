import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { offerable } from '../../../lib/deletedMember'
import { Modal, Button, Note, Select, Input, TextArea, SegmentedControl, ConfirmDiscardSheet, useToast } from '../../../components/ui'
import { useUnsavedChangesGuard } from '../../../lib/forms'
import { useAuth } from '../../../hooks/useAuth'
import { useAllParticipants, useParticipants, useTrip } from '../../../lib/queries/useTrip'
import { useExpenses } from '../../../lib/queries/useExpenses'
import { useSettlements } from '../../../lib/queries/useSettlements'
import { usePayGate } from '../../../lib/queries/useHeld'
import { mayRecord, payGate } from '../../../lib/money/payGate'
import { holdWords } from '../../../lib/money/positionWords'
import { MoneyUnread } from '../components/MoneyUnread'
import { useCarriedBalances } from '../../../lib/queries/useCarriedBalances'
import { computeRemainingSuggestions } from './settleUpLogic'
import { firstNames } from './firstNames'
import { explainMoneyPosition } from '../../../lib/cost/moneyEquation'
import { buildMoneyPositionView } from '../money-space/moneyPositionView'
import { buildSettleUpPeople } from './settleUpPeople'
import { inTripCurrencyMinor, tripForeignRates } from './foreignPaid'
import { amountText as moneyText } from './pay/providers'
import { parseMoneyInput } from '../../../lib/money/parseMoneyInput'
import { MoneyQuestion } from '../components/MoneyQuestion'
import { currencySymbol, formatMoney } from '../lib/formatMoney'
import { SAVING_PAYMENT, useSavingPayment } from '../../../lib/queries/moneySaving'
import { useRecordPayment, overDebtFigures, duplicateOf, isOnRecord, readPaymentsNow, type RecordPaymentResult } from '../../../lib/queries/useRecordPayment'
import { confirmReceivedPayment } from '../../../lib/queries/useSettlements'
import { refreshMoney } from '../../../lib/queries/refreshMoney'
import { refusedAnyway } from './recordRefusal'
import { useTripActivityLog } from '../../organizer/lib/activity'
import { draftKey, openState, recordPaymentState } from './recordPaymentState'
import { DuplicatePaymentQuestion } from './DuplicatePaymentQuestion'
import { newExpenseClientId } from '../editor/clientId'
import { todayLocal } from '../../../lib/localDate'
import {
  PAYMENT_METHODS,
  overDebtWarning,
  PAYMENT_CHECK_FAILED,
  recordButtonLabel,
  recordHint,
  recordPaymentErrorMessage,
  recordedToast,
  validateRecordPayment, thirdDecimalRefusal,
  type PaymentDirection,
  type RecordPaymentForm,
} from './recordPaymentLogic'
import { PayOptions } from './pay/PayOptions'
import { hiddenDetailsLine } from './pay/changeLine'
import { useOnline } from '../../../lib/useOnline'
import { PayReturnPrompt } from './pay/PayReturnPrompt'
import { clearPayment, rememberPayment, startPayment } from './pay/pendingPayment'
import { settleUnavailable } from '../../../lib/money/settleSupport'
import { useHoldFocus } from '../lib/focus'
import { EMPTY_PAYEE, usePayees } from './pay/usePayees'
import { toMinorUnits } from '../../../lib/money/minorUnits'
import { friendlyMessage } from '../../../lib/errors/friendlyError'

export interface RecordPaymentSheetProps {
  isOpen: boolean
  onClose: () => void
  tripId: string
  baseCurrency: string
  /** Balances are frozen: the payments are the listed ones, so recording by hand is closed (the database says the same). */
  frozen: boolean
  /** Start with this person chosen (e.g. from a row). */
  presetOtherUserId?: string
  /** Start with this amount filled in, as typed. */
  presetAmountText?: string
  /** Opened from "Change the details" on the "Did you pay?" question: the question is not asked again inside. */
  fromQuestion?: boolean
}

// one-primary: "Record it anyway" replaces the submit button, never beside it
function blankForm(otherUserId = '', amountText = ''): RecordPaymentForm {
  return { direction: 'i_paid', otherUserId, amountText, method: 'Bank transfer', customMethod: '', paidOn: todayLocal(), note: '' } // copy-ok: the name of a way to pay
}

/**
 * "Record a payment": "I paid Sam £40" (or "Sam paid me £40") at any time, without freezing the trip. One idempotent save: the id is chosen when the sheet opens,
 * so a double tap or a retry records it once. The payer's record waits for the receiver to confirm; the receiver's own record counts at once.
 */
export function RecordPaymentSheet({ isOpen, onClose, tripId, baseCurrency, frozen, presetOtherUserId, presetAmountText, fromQuestion }: RecordPaymentSheetProps) {
  const { user } = useAuth()
  const { showToast } = useToast()
  const { data: participants = [] } = useParticipants(tripId)
  const record = useRecordPayment(tripId)
  // another record still on its way (from "Did you pay?" or a sheet just closed)
  const waiting = useSavingPayment(tripId) && !record.isPending
  const holdFocus = useHoldFocus()
  const trip = useTrip(isOpen ? tripId : undefined).data
  const tripName = trip?.name ?? 'Trip'
  const organises = participants.some((p) => p.user_id === user?.id && p.role === 'organizer' && p.active !== false)
  const online = useOnline()

  const initial = useRef(blankForm(presetOtherUserId, presetAmountText))
  const [form, setForm] = useState<RecordPaymentForm>(initial.current)
  const key = draftKey(form, baseCurrency)
  const [saving, dispatch] = useReducer(recordPaymentState, undefined, () => openState(key, newExpenseClientId()))
  const { clientId, duplicate } = saving
  const [warning, setWarning] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const queryClient = useQueryClient()
  // "It's the same one" being checked against the server
  const [checking, setChecking] = useState(false)
  const latestKey = useRef(key)
  latestKey.current = key
  const logActivity = useTripActivityLog(tripId)
  // set synchronously so a double tap cannot start two saves before React re-renders the disabled button
  const submitting = useRef(false)
  const wasOpen = useRef(isOpen)

  useEffect(() => {
    if (isOpen && !wasOpen.current) {
      const seeded = blankForm(presetOtherUserId, presetAmountText)
      setSuggestionUsed(false)
      setForeign(null)
      autoNote.current = ''
      autoAmount.current = ''
      initial.current = seeded
      setForm(seeded)
      dispatch({ type: 'open', key: draftKey(seeded, baseCurrency), clientId: newExpenseClientId() })
      setWarning(null)
      setError(null)
      setChecking(false)
      submitting.current = false
    }
    wasOpen.current = isOpen
  }, [isOpen, presetOtherUserId, presetAmountText, baseCurrency])

  // My suggested payments (to open with the largest filled in) and the trip's foreign rates.
  const openTripId = isOpen && !frozen ? tripId : undefined
  const { data: expensesData } = useExpenses(openTripId)
  const { data: settlements } = useSettlements(openTripId)
  const carried = useCarriedBalances(openTripId)
  const { carryovers } = carried
  const { data: allParticipants = [] } = useAllParticipants(openTripId)
  const expenses = useMemo(() => expensesData?.expenses ?? [], [expensesData])
  // Whether the person writing this down may be asked to pay: yes, no, or not known yet.
  const gate = usePayGate(openTripId, user?.id)
  const known = gate.kind !== 'unknown'
  const isHeld = gate.kind === 'held'
  const mySuggestions = useMemo(() => {
    if (!user || !expensesData || !settlements || !carried.known || !known) return []
    const people = buildSettleUpPeople({ expenses, settlements, carryovers, baseCurrency, active: participants, all: allParticipants })
    const both = [true, false].flatMap((simplify) => computeRemainingSuggestions(expenses, settlements, people, baseCurrency, simplify, carryovers).map((t) => ({ ...t, simplify })))
    // nothing is filled in about a payment the gate would not ask for (held, or on hold over payments that look the same)
    const input = { expenses, settlements, participantIds: participants.map((p) => p.user_id), baseCurrency, carryovers }
    return both.filter((t) => (t.from === user.id || t.to === user.id) && payGate(input, t.from).kind === 'pay')
  }, [user, expensesData, expenses, settlements, carried.known, carryovers, baseCurrency, participants, allParticipants, known])
  // For somebody who owes only because of money not yet confirmed: what there is to confirm, and that there is nothing to pay back yet.
  const held = useMemo(() => {
    if (!user || !expensesData || !settlements || !isHeld) return null
    const equation = explainMoneyPosition({ expenses, settlements, carryovers, participantUserIds: participants.map((p) => p.user_id), currentUserId: user.id, baseCurrency, names: firstNames(allParticipants, participants) })
    return buildMoneyPositionView(equation).held
  }, [user, expensesData, expenses, settlements, isHeld, carryovers, baseCurrency, participants, allParticipants])
  const suggestedFor = (otherId: string, direction: PaymentDirection) => {
    const t = mySuggestions.find((s) => s.simplify && (direction === 'i_paid' ? s.from === user?.id && s.to === otherId : s.to === user?.id && s.from === otherId))
    return t ? moneyText(toMinorUnits(t.amount, baseCurrency), baseCurrency) : ''
  }

  // Filled in once, when the figures arrive, and only into a form nobody has touched: a figure never changes under the person after that.
  const [suggestionUsed, setSuggestionUsed] = useState(false)
  useEffect(() => {
    // (`form !== initial.current`: the person has typed, or the form is still being seeded afresh in this same pass)
    if (!isOpen || frozen || suggestionUsed || !expensesData || !settlements || !carried.known || form !== initial.current || !known) return
    setSuggestionUsed(true)
    if (presetOtherUserId || presetAmountText) return
    const largest = mySuggestions.filter((t) => t.simplify && t.from === user?.id).sort((a, b) => b.amount - a.amount)[0]
    if (!largest) return
    const seeded = blankForm(largest.to, moneyText(toMinorUnits(largest.amount, baseCurrency), baseCurrency))
    initial.current = seeded
    setForm(seeded)
  }, [isOpen, frozen, suggestionUsed, expensesData, settlements, carried.known, known, mySuggestions, presetOtherUserId, presetAmountText, form, user?.id, baseCurrency])

  // "Paid in another currency?": null while closed.
  const rates = useMemo(() => tripForeignRates(expenses, baseCurrency), [expenses, baseCurrency])
  const [foreign, setForeign] = useState<{ currency: string; text: string } | null>(null)
  const autoNote = useRef('')
  const autoAmount = useRef('')
  const foreignRate = foreign ? rates.find((r) => r.currency === foreign.currency) : undefined
  const foreignRefusal = (f: { currency: string; text: string }) => {
    const parsed = parseMoneyInput(f.text, f.currency)
    if (parsed.ok) return thirdDecimalRefusal(parsed.value, f.currency) ?? undefined
    // a box with two readings has the question under it instead
    return parsed.empty || parsed.ambiguous ? undefined : parsed.reason
  }
  const paidForeign = (next: { currency: string; text: string }) => {
    setForeign(next)
    const rate = rates.find((r) => r.currency === next.currency)
    const parsed = parseMoneyInput(next.text, next.currency)
    if (!rate || !parsed.ok || parsed.minor <= 0 || thirdDecimalRefusal(parsed.value, next.currency)) {
      // what was worked out from the box before this is no longer what was paid, so it cannot be recorded
      // told by the figure itself, not by the note: the person may have written their own
      if (autoAmount.current && form.amountText === autoAmount.current) patch({ amountText: '' })
      // nor is the note written for it, so it must not go with a figure typed by hand
      if (autoNote.current && form.note === autoNote.current) patch({ note: '' })
      return
    }
    const minor = inTripCurrencyMinor(parsed.value, rate, baseCurrency)
    const note = `${formatMoney(parsed.value, next.currency)} in cash`
    const keepNote = form.note !== '' && form.note !== autoNote.current
    autoNote.current = note
    autoAmount.current = minor > 0 ? moneyText(minor, baseCurrency) : ''
    patch({ amountText: autoAmount.current, method: 'Cash', ...(keepNote ? {} : { note }) })
  }

  // a changed payment is a new one: the question goes and a new id is chosen (before the next tap can be handled)
  useLayoutEffect(() => {
    dispatch({ type: 'draft', key, clientId: newExpenseClientId() })
  }, [key])

  const isDirty = form.amountText !== initial.current.amountText || form.note !== '' || form.otherUserId !== initial.current.otherUserId
  const { confirmClose, guardProps } = useUnsavedChangesGuard(isOpen && isDirty)
  // nothing is written while the question shows, so closing then is like closing any other time
  const handleClose = () => confirmClose(onClose)

  const { data: payees } = usePayees(isOpen && !frozen && form.direction === 'i_paid' && form.otherUserId ? [form.otherUserId] : [])

  const others = offerable(participants).filter((p) => p.active && p.user_id !== user?.id)
  const otherName = (id: string) => {
    const u = others.find((p) => p.user_id === id)?.user
    return u?.full_name?.split(' ')[0] || u?.first_name || 'them'
  }
  const patch = (p: Partial<RecordPaymentForm>) => {
    setForm((f) => ({ ...f, ...p }))
    // a changed figure is a new question: the "more than you owe" warning belongs to the old one
    if ('amountText' in p || 'otherUserId' in p || 'direction' in p) setWarning(null)
    setError(null)
  }

  // People I owe or who owe me first, then everybody else.
  const related = new Set(mySuggestions.map((t) => (t.from === user?.id ? t.to : t.from)))
  const option = (p: (typeof others)[number]) => ({ value: p.user_id, label: p.user.full_name || 'Someone' })
  const first = others.filter((p) => related.has(p.user_id)).map(option)
  const rest = others.filter((p) => !related.has(p.user_id)).map(option)
  const personOptions = first.length > 0 && rest.length > 0 ? [...first, { value: 'someone-else', label: 'Someone else', disabled: true }, ...rest] : [...first, ...rest]

  const check = validateRecordPayment(form, baseCurrency, todayLocal())
  const name = form.otherUserId ? otherName(form.otherUserId) : 'them'

  // "I paid" waits until it is known that there is something to pay; money somebody else sent waits only for the figures being read.
  const notKnownYet = gate.kind === 'unknown' && gate.pending && form.direction === 'i_paid'
  const unreadable = gate.kind === 'unknown' && !gate.pending && form.direction === 'i_paid' ? gate : null
  const reading = carried.pending || notKnownYet
  const save = (confirmOver: boolean, anywayId?: string) => {
    // nothing is kept to send later
    if (submitting.current || waiting || reading || unreadable || !check.ok || !user || !online) return
    submitting.current = true
    setError(null)
    const iPaid = form.direction === 'i_paid'
    record.mutate(
      {
        ...(iPaid ? { toUserId: form.otherUserId, fromUserId: null, gate } : { toUserId: user.id, fromUserId: form.otherUserId }),
        amountMajor: check.amountMajor,
        note: check.note,
        method: check.method,
        paidOn: form.paidOn,
        clientId: anywayId ?? clientId,
        confirmOver,
        askDuplicate: !anywayId && !saving.insisted,
      },
      {
        onSuccess: (res) => recorded(res),
        onError: (err) => {
          submitting.current = false
          const existing = duplicateOf(err)
          if (existing) {
            setWarning(null)
            // no question when the answer could only be refused
            const refused = refusedAnyway(queryClient, tripId, { from: iPaid ? user.id : form.otherUserId, to: iPaid ? form.otherUserId : user.id, amountMajor: check.amountMajor })
            if (refused) return setError(refused)
            dispatch({ type: 'refused', key, existing, confirmOver })
            return
          }
          const figures = overDebtFigures(err)
          // "you owe" would name money a held person is not asked for
          if (figures) setWarning(held && iPaid ? `${held.ask} Record it anyway if it is right.` : overDebtWarning(figures.owesMinor, baseCurrency, form.direction, name))
          else setError(recordPaymentErrorMessage(err))
        },
      }
    )
  }

  const recorded = (res: RecordPaymentResult) => {
    clearPayment()
    showToast({ type: 'success', ...recordedToast(res.status, form.direction, name, res.replayed) })
    onClose()
  }
  const recordAnyway = () => {
    if (!duplicate) return
    const id = newExpenseClientId()
    dispatch({ type: 'anyway', clientId: id })
    save(duplicate.confirmOver, id)
  }
  const sameOne = async () => {
    if (!duplicate || !user || submitting.current) return
    const done = (message: string) => {
      clearPayment()
      showToast({ type: 'success', message })
      onClose()
    }
    const { id } = duplicate.existing
    submitting.current = true
    setChecking(true)
    setError(null)
    try {
      // it may have been removed since the question was asked
      const found = await readPaymentsNow(queryClient, tripId).then(
        (rows) => ({ row: rows.find((s) => s.id === id && isOnRecord(s)) }),
        () => null
      )
      if (latestKey.current !== key) return
      if (!found) return setError(PAYMENT_CHECK_FAILED)
      if (!found.row) return dispatch({ type: 'gone', id })
      // only the person receiving it can confirm it, so only they do anything here
      if (form.direction !== 'they_paid' || found.row.status !== 'marked_paid') return done('Nothing new was recorded')
      // design-ok: the activity log's stored wording
      if (await confirmReceivedPayment(queryClient, tripId, id)) logActivity({ verb: 'settlement_confirmed', entity: { type: 'settlement', id, label: `${name} → You` } })
      void refreshMoney(queryClient, tripId)
      done('Payment confirmed')
    } catch (err) {
      setError(friendlyMessage(err))
    } finally {
      submitting.current = false
      setChecking(false)
    }
  }
  const recordIt = () => {
    if (!duplicate) return
    dispatch({ type: 'record' })
    save(duplicate.confirmOver)
  }

  const started = (method: string) => ({
    userId: user?.id ?? '',
    tripId,
    settlementId: null,
    toUserId: form.otherUserId,
    toName: name,
    amountMinor: check.ok ? toMinorUnits(check.amountMajor, baseCurrency) : 0,
    currency: baseCurrency,
    method,
    clientId,
  })

  const showQuietAmountError = !check.ok && check.field === 'amount' && !check.quiet

  return (
    <Modal isOpen={isOpen} onClose={handleClose} title="Record a payment" size="sm">
      {frozen || settleUnavailable(baseCurrency) ? (
        <div className="space-y-4">
          <p className="text-body text-[var(--text-secondary)]">
            {settleUnavailable(baseCurrency) ?? 'Balances are frozen while people settle up, so the payments are the ones listed on Settle up. Mark one of those as paid, or ask an organiser to unfreeze them.'}
          </p>
          <Button variant="secondary" fullWidth onClick={onClose}>
            Close
          </Button>
        </div>
      ) : (
        <form
          ref={holdFocus}
          className="space-y-4"
          // the button's `missing` line says what is wrong (validateRecordPayment), a later date included
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            save(false)
          }}
        >
          <SegmentedControl<PaymentDirection>
            aria-label="Who paid"
            fullWidth
            options={[
              { value: 'i_paid', label: 'I paid' },
              { value: 'they_paid', label: 'They paid me' },
            ]}
            value={form.direction}
            // a figure that was filled in for one way round is not carried to the other
            onChange={(direction) => patch(form.amountText === suggestedFor(form.otherUserId, form.direction) && form.amountText ? { direction, amountText: suggestedFor(form.otherUserId, direction) } : { direction })}
          />

          {held && form.direction === 'i_paid' && <p className="text-body text-[var(--text-secondary)]">{`${held.said}. ${held.ask}`}</p>}

          <Select
            id="rec-person"
            label={form.direction === 'i_paid' ? 'Who did you pay?' : 'Who paid you?'}
            placeholder="Choose a person"
            options={personOptions}
            value={form.otherUserId}
            onChange={(e) => {
              const otherUserId = e.target.value
              // nor one filled in for one person to the next
              const filledIn = form.amountText === '' || form.amountText === suggestedFor(form.otherUserId, form.direction)
              patch(filledIn ? { otherUserId, amountText: suggestedFor(otherUserId, form.direction) } : { otherUserId })
            }}
          />

          <Input
            id="rec-amount"
            label={`Amount (${baseCurrency})`}
            inputMode="decimal"
            autoComplete="off"
            value={form.amountText}
            onChange={(e) => patch({ amountText: e.target.value })}
            error={showQuietAmountError && !check.ok ? check.reason : undefined}
            placeholder="0.00"
          />
          <MoneyQuestion text={form.amountText} currency={baseCurrency} onPick={(amountText) => patch({ amountText })} />

          {rates.length > 0 &&
            (foreign && foreignRate ? (
              <div className="space-y-2">
                {rates.length > 1 && (
                  <Select label="Which currency?" options={rates.map((r) => ({ value: r.currency, label: r.currency }))} value={foreign.currency} onChange={(e) => paidForeign({ currency: e.target.value, text: foreign.text })} />
                )}
                <Input
                  id="rec-foreign"
                  label={`${form.direction === 'i_paid' ? 'I paid' : 'They paid'} ${currencySymbol(foreign.currency)}`}
                  inputMode="decimal"
                  autoComplete="off"
                  value={foreign.text}
                  onChange={(e) => paidForeign({ currency: foreign.currency, text: e.target.value })}
                  error={foreignRefusal(foreign)}
                  helperText={`At the trip's latest rate, ${Number(foreignRate.rate.toPrecision(6))}. Change the amount or the note if you agreed otherwise.`}
                />
                <MoneyQuestion text={foreign.text} currency={foreign.currency} onPick={(text) => paidForeign({ currency: foreign.currency, text })} />
              </div>
            ) : (
              <Button type="button" variant="quiet" onClick={() => setForeign({ currency: rates[0].currency, text: '' })}>
                Paid in another currency?
              </Button>
            ))}

          <Select
            label="How was it paid?"
            options={PAYMENT_METHODS.map((m) => ({ value: m, label: m }))}
            value={form.method}
            onChange={(e) => patch({ method: e.target.value })}
          />
          {form.method === 'Other' && <Input id="rec-method" label="Method name" value={form.customMethod} maxLength={100} placeholder="e.g. Wise" onChange={(e) => patch({ customMethod: e.target.value })} />}

          <Input id="rec-date" label="Date paid" type="date" value={form.paidOn} max={todayLocal()} onChange={(e) => patch({ paidOn: e.target.value })} />

          <TextArea label="Note (optional)" value={form.note} maxLength={500} placeholder="e.g. Cash for the taxi" onChange={(e) => patch({ note: e.target.value })} />

          {form.otherUserId && <p className="text-meta text-[var(--text-muted)]">{recordHint(form.direction, name)}</p>}

          {/* why nothing is filled in, and there is no way to pay from here */}
          {form.direction === 'i_paid' && gate.kind === 'onHold' && <Note tone="warn">{holdWords(gate.hold, user?.id ?? '', user?.id, (id) => firstNames(allParticipants, participants)[id] ?? 'Someone')}</Note>}
          {form.direction === 'i_paid' && mayRecord(gate) && user && payees?.[form.otherUserId] && check.ok && (
            <PayOptions
              {...(gate.kind === 'pay' ? { canPay: true as const, permit: gate } : { canPay: true as const, ownAmount: gate })}
              payee={payees[form.otherUserId] ?? EMPTY_PAYEE}
              payeeName={name}
              amountMinor={toMinorUnits(check.amountMajor, baseCurrency)}
              currency={baseCurrency}
              tripName={tripName}
              payerName={participants.find((p) => p.user_id === user.id)?.user?.full_name ?? ''}
              viewerOrganises={organises}
              onStart={(method) => startPayment(started(method))}
              onRemember={() => rememberPayment(started('Bank transfer'))} // copy-ok: the name of a way to pay
            />
          )}
          {/* before an amount is typed there are no pay buttons to say it, so it is said here */}
          {form.direction === 'i_paid' && !check.ok && payees?.[form.otherUserId]?.visible === false && <p className="text-meta text-[var(--text-muted)]">{hiddenDetailsLine(name, organises)}</p>}
          {!fromQuestion && <PayReturnPrompt tripId={tripId} userId={user?.id} onDone={onClose} changeable={false} />}

          {warning && (
            <p className="text-body text-[var(--text-warn)]" role="alert">
              {warning}
            </p>
          )}
          {error && (
            <p className="text-body text-[var(--text-danger)]" role="alert">
              {error}
            </p>
          )}

          {unreadable && <MoneyUnread carriedFailed={unreadable.carriedFailed} onRetry={unreadable.retry} />}

          {unreadable ? null : duplicate ? (
            <DuplicatePaymentQuestion
              existing={duplicate.existing}
              viewerId={user?.id}
              receiverName={form.direction === 'i_paid' ? name : null}
              busy={record.isPending || checking}
              onSame={() => void sameOne()}
              onAnyway={duplicate.existing.gone ? recordIt : recordAnyway}
              onNotNow={onClose}
            />
          ) : warning ? (
            <div className="space-y-2">
              <Button write type="button" variant="primary" fullWidth onClick={() => save(true)} isLoading={record.isPending || waiting || reading} disabled={record.isPending}>
                Record it anyway
              </Button>
              <Button type="button" variant="secondary" fullWidth onClick={() => setWarning(null)} disabled={record.isPending}>
                Change the amount
              </Button>
            </div>
          ) : (
            <div>
            <Button
              write
              type="submit"
              variant="primary"
              fullWidth
              isLoading={record.isPending || waiting || reading}
              disabled={record.isPending}
              missing={check.ok ? null : { text: check.reason, field: `rec-${check.field}` }}
            >
              {recordButtonLabel(form, baseCurrency, name, check)}
              {waiting && <span className="sr-only"> {SAVING_PAYMENT}</span>}
            </Button>
            </div>
          )}
        </form>
      )}
      <ConfirmDiscardSheet isOpen={guardProps.showConfirm} onKeep={guardProps.onKeep} onDiscard={guardProps.onDiscard} />
    </Modal>
  )
}
