import { useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Banner, Button, Card, Disclosure, Note, Row, Section, Skeleton, useToast } from '../../../components/ui'
import { loadView } from '../../../lib/queries/loadView'
import { useOnline } from '../../../lib/useOnline'
import { useSavedCopyAt } from '../../../lib/offline/savedCopy'
import { LookAlikeCard } from './view/LookAlikeCard'
import { lookAlikeCards, receiverWords } from './confirmPayments'
import { firstNames } from './firstNames'
import { frozenReader } from './frozenReader'
import { fromMinorUnits } from '../../../lib/money/minorUnits'
import { formatInstantDay, deviceZone } from '../../../lib/time'
import { ShareMessageSheet } from '../../../components/ui/ShareMessageSheet'
import { tripLink } from '../../../lib/share/tripLinks'
import { formatDateShort } from '../../../lib/time'
import { ExpenseFetchErrorState } from '../components/ExpenseFetchErrorState'
import { useAuth } from '../../../hooks/useAuth'
import { useExpenses, type ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import { useParticipants, useAllParticipants } from '../../../lib/queries/useTrip'
import { useTripPermissions } from '../../../hooks/useTripPermissions'
import {
  useSettlements,
  fetchSettlements,
  useUpdateSettlementStatus,
  useFreezeSettlements,
  useUnfreezeSettlements,
  useCreateSettlementCarryover,
  useSettleOnBehalf,
} from '../../../lib/queries/useSettlements'
import { useCarriedBalances } from '../../../lib/queries/useCarriedBalances'
import { queryKeys } from '../../../lib/queries/queryKeys'
import { useTripActivityLog } from '../../organizer/lib/activity'
import { useActivityFeed } from '../../../lib/queries/useActivityFeed'
import {
  computeRemainingSuggestions,
  readLegacySnapshot,
  buildSnapshot,
  mismatchesNow,
  findDuplicatePayments,
  unresolvedDuplicateGroups,
} from './settleUpLogic'
import { DuplicatePaymentsNotice } from './DuplicatePaymentsNotice'
import { largestGroup } from '../../../lib/money/lookAlikeLead'
import { buildFreezeSuggestions, knownPaidIds, partitionStaleSuggested, PREVIOUS_FREEZE_LABEL, freezeBlockedByLookAlikes } from './settlementFreeze'
import { displayNames } from '../claims/claimNames'
import { freezeRequestMessage, reminderMessage, whoPaysWhomMessage } from './messages'
import { whyThisPerson } from './whyThisPerson'
import { formatMoney } from '../lib/formatMoney'
import { toMinorUnits } from '../../../lib/money/minorUnits'
import { computeBalances, findFreezeBlockingReceipts, partitionCarryovers } from '../lib/balances'
import { countedOfGroup, positions } from '../../../lib/money/position'
import { payGate, UNKNOWN_PAY_GATE, type PayPermit } from '../../../lib/money/payGate'
import { buildSettleUpPeople, LEFT_TRIP_SUFFIX } from './settleUpPeople'
import { isDeletedMember } from '../../../lib/deletedMember'
import { useCarryoverCandidates } from './useCarryoverCandidates'
import { settleUnavailable } from '../../../lib/money/settleSupport'
import { useTripSecrets } from '../../../lib/queries/useTripSecrets'
import { focusOn, scrollBehaviour, useHoldFocus } from '../lib/focus'
import {
  buildSettleAllList,
  settleAllSkipReason,
  SKIPPED,
  type SettleAllRow,
  canOfferSettleAll,
  isEverythingSettled,
  onBehalfRecordsBySettlement,
  summariseBatch,
  type BatchOutcome,
  type OnBehalfAction,
} from './settleOnBehalf'
import { paymentNoticeBySettlement } from './paymentNoticeStatus'
import { DISPUTED_PAYMENT_PAUSE, disputedPayments, disputeSupported } from './paymentDispute'
import { SettleAllDialog } from './SettleAllDialog'
import { mayRecordByHand } from './paymentPowers'
import { UnclaimedReceiptsNotice } from './UnclaimedReceiptsNotice'
import { FreezeUnclaimedDialog, type ReceiptCandidate } from './FreezeUnclaimedDialog'
import { describeWriteError } from '../../../lib/writeRefusals'
import { freezeGate, isOverclaimedReceiptsError, isUnclaimedReceiptsError, parseServerReceiptDetail, receiptsForNotice, type ServerReceiptReport } from './unclaimedReceipts'
import { isMissingRatesError, isStaleLedgerError, missingRatesCountFromError, missingRatesMessage, STALE_LEDGER_MESSAGE } from './freezeRefusals'
import type { Blocked } from '../../../components/ui/blocked'
import { PaymentDetailsSheet } from './PaymentDetailsSheet'
import { MarkPaidSheet } from './MarkPaidSheet'
import { pendingStand } from './pendingDifference'
import { payNowNote } from '../lib/askWords'
import { RecordPaymentSheet } from './RecordPaymentSheet'
import { SAVING_PAYMENT, useSavingPayment } from '../../../lib/queries/moneySaving'
import { StatementSheet } from './statement/StatementSheet'
import { tripWriteState } from '../../trip-lifecycle/lib/tripWritable'
import { PayOptions } from './pay/PayOptions'
import { PayLine, PayText } from './pay/PayText'
import { handleChangeLine } from './pay/changeLine'
import { PayReturnPrompt } from './pay/PayReturnPrompt'
import { askAboutPayment, rememberPayment, startPayment, usePendingPayment } from './pay/pendingPayment'
import { EMPTY_PAYEE, usePayees } from './pay/usePayees'
import { formatSortCode } from './pay/handles'
import { newExpenseClientId } from '../editor/clientId'
import { explainMoneyPosition } from '../../../lib/cost/moneyEquation'
import { buildMoneyPositionView } from '../money-space/moneyPositionView'
import { useMoneyInputsSettled } from '../money-space/useMoneyInputsSettled'
import { todayLocal } from '../../../lib/localDate'
import { settleStatement } from './settleStatement'
import { owesByHeadline, settleUpPrimary } from './settleUpPrimary'
import { PaymentCard, type PaymentContext } from './view/PaymentCard'
import { SuggestedRows } from './view/SuggestedRows'
import { ClosingCard } from './view/ClosingCard'
import { FreezeSection, FrozenSection } from './view/FreezeSection'
import { FreezeStep } from './view/FreezeStep'
import { WaitingListed } from './view/WaitingListed'
import { freezeListKey } from './view/freezeList'
import { CarriedOver, OtherTripsDisclosure } from './view/OtherTrips'
import { buildExpenseLedgerCsv, buildSettlementSummaryCsv, downloadCsv } from '../lib/csvExport'
import type { Settlement, SettlementCarryover } from '../../../lib/queries/useSettlements'
import type { Trip } from '../../../types'
import { friendlyMessage } from '../../../lib/errors/friendlyError'
import { buildCarryover } from './paymentPayloads'

export interface SettleUpTabProps {
  /** `?open=payment:<id>` for the receiver: scroll to that payment and highlight its "Confirm received" row (nothing is confirmed automatically). */
  initialConfirmId?: string
  /** Scroll to the "recorded twice" notice (the Money header's hint). */
  focusDuplicates?: boolean
  trip: Trip
}

/**
 * Settle Up v2 (plan §12): freeze flow, fewest-payments suggestions (or paying each other back, chosen while freezing),
 * suggested -> marked_paid -> confirmed status flow, recipient payment
 * details card, CSV export, cross-trip carryover.
 */
export function SettleUpTab({ trip, initialConfirmId, focusDuplicates }: SettleUpTabProps) {
  const { user } = useAuth()
  const { showToast } = useToast()
  const queryClient = useQueryClient()
  const expensesQuery = useExpenses(trip.id)
  const { data: expensesData, refetch: refetchExpenses } = expensesQuery
  const { data: participants = [], isLoading: participantsLoading } = useParticipants(trip.id)
  // Includes removed people (active=false) so anyone who left with expense history can still be named.
  const { data: allParticipants = [], isLoading: allParticipantsLoading } = useAllParticipants(trip.id)
  const settlementsQuery = useSettlements(trip.id)
  const { data: settlements = [], refetch: refetchSettlements } = settlementsQuery
  // Already-folded cross-trip carryovers for THIS trip (as fold target) --
  // wired into computeSuggestedPayments/computeBalances below so a folded
  // debt actually changes what's owed here, not just the success toast.
  const carried = useCarriedBalances(trip.id)
  const { carryovers } = carried
  // Audit finding #7: this used to gate on expenses' isLoading alone, so the
  // screen could render its balance-derived cards (which read participants/
  // settlements too) with partially-loaded data on a slow
  // connection instead of the skeleton.
  // What the screen cannot do without: with saved data on screen a failed refresh is not an error (143 item 10).
  const loaded = loadView(expensesQuery, settlementsQuery, carried.query)
  const isLoading = loaded === 'loading' || participantsLoading || allParticipantsLoading

  useEffect(() => {
    if (!initialConfirmId || isLoading) return
    let off: ReturnType<typeof setTimeout> | undefined
    const el = document.getElementById(`settlement-${initialConfirmId}`)
    const ring = ['outline-2', '-outline-offset-2', 'outline-[var(--action)]']
    const on = setTimeout(() => {
      if (!el) return
      el.scrollIntoView({ block: 'center', behavior: scrollBehaviour() })
      el.classList.add(...ring)
      off = setTimeout(() => el.classList.remove(...ring), 2200)
    }, 150)
    return () => {
      clearTimeout(on)
      clearTimeout(off)
      el?.classList.remove(...ring)
    }
  }, [initialConfirmId, isLoading])

  useEffect(() => {
    if (!focusDuplicates || isLoading) return
    const on = setTimeout(() => document.getElementById('duplicate-payments')?.scrollIntoView({ block: 'center', behavior: scrollBehaviour() }), 150)
    return () => clearTimeout(on)
  }, [focusDuplicates, isLoading])

  const updateStatus = useUpdateSettlementStatus(trip.id)
  const freezeSettlements = useFreezeSettlements(trip.id)
  const unfreezeSettlements = useUnfreezeSettlements(trip.id)
  const createCarryover = useCreateSettlementCarryover(trip.id)
  const logTypedActivity = useTripActivityLog(trip.id)
  const settleOnBehalf = useSettleOnBehalf(trip.id)
  const { data: activityEntries = [] } = useActivityFeed(trip.id)
  const inputsSettled = useMoneyInputsSettled(trip.id)
  const pendingPayment = usePendingPayment(trip.id, user?.id)

  const holdFocus = useHoldFocus()
  const [freezeStepOpen, setFreezeStepOpen] = useState(false)
  const [recordOpen, setRecordOpen] = useState(false)
  // The one message being written, if any: a reminder, a question to an organiser, or who pays whom.
  const [message, setMessage] = useState<{ key: string; title: string; text: string; intro?: string } | null>(null)
  // while my own freeze is going through, the trip turning frozen is not somebody else's doing
  const freezingNow = useRef(false)
  const [statementOpen, setStatementOpen] = useState(false)
  const [paymentDetailsOpen, setPaymentDetailsOpen] = useState(false)
  const [markPaidTargetId, setMarkPaidTargetId] = useState<string | null>(null)
  const [isFreezing, setIsFreezing] = useState(false)
  const [unclaimedDialogOpen, setUnclaimedDialogOpen] = useState(false)
  const [serverRefusedUnclaimed, setServerRefusedUnclaimed] = useState(false)
  const [serverReport, setServerReport] = useState<ServerReceiptReport | null>(null)
  const [settleAllOpen, setSettleAllOpen] = useState(false)
  const [settleAllRunning, setSettleAllRunning] = useState(false)
  const [settleAllOutcome, setSettleAllOutcome] = useState<BatchOutcome | null>(null)
  const [isUnfreezing, setIsUnfreezing] = useState(false)
  const { data: carryoverCandidates = [] } = useCarryoverCandidates(trip.id, user?.id)

  const expenses = useMemo(() => expensesData?.expenses ?? [], [expensesData])
  // Everyone who appears in the money, not just the active roster: someone
  // removed earlier (or via the API) with expense history keeps their
  // balance and is shown as "left the trip", so the ledger always sums to zero.
  const people = useMemo(
    () => buildSettleUpPeople({ expenses, settlements, carryovers, baseCurrency: trip.base_currency, active: participants, all: allParticipants }),
    [expenses, settlements, carryovers, trip.base_currency, participants, allParticipants]
  )
  const leftPeople = people.filter((p) => p.left)
  // The live row (not a copy taken at tap time) so the sheet sees it move on.
  const markPaidTarget: Settlement | null = settlements.find((s) => s.id === markPaidTargetId) ?? null
  const duplicatePayments = useMemo(() => findDuplicatePayments(settlements, trip.base_currency), [settlements, trip.base_currency])
  // Freeze is blocked (here and in the server function) while a payment recorded twice is unresolved.
  const doubled = useMemo(() => unresolvedDuplicateGroups(settlements, trip.base_currency), [settlements, trip.base_currency])
  const freezeBlockedByDuplicates = largestGroup(doubled)
  // What anybody may be asked to pay is the gate's answer, the same one Today, the to-dos, the emails and the assistant take.
  const gateOf = (id: string) => payGate({ expenses, settlements, participantIds: participants.map((p) => p.user_id), baseCurrency: trip.base_currency, carryovers, frozen: isFrozen }, id)
  const secrets = useTripSecrets(trip.id)

  // Freeze and Unfreeze (which leads to a refreeze) are also paused while a payment is flagged "hasn't arrived": a flagged
  // payment still counts as sent, so a refreeze would hide it (see disputedPayments). UI guard only; the freeze RPCs are unchanged.
  const disputedList = useMemo(() => disputedPayments(settlements), [settlements])
  const freezeBlockedByDisputes = disputedList.length > 0
  const showFirstDisputed = () => document.getElementById(`settlement-${disputedList[0]?.id}`)?.scrollIntoView({ block: 'center', behavior: scrollBehaviour() })

  // Freeze/unfreeze: trip organiser, creator or site admin (one shared rule,
  // see useTripPermissions). The trips-row snapshot write is RLS-protected, so
  // a non-manager's click used to insert a batch of settlement rows while the
  // snapshot write silently no-op'd.
  // NOTE: the settlements UPDATE and settlement_carryovers INSERT RLS policies use
  // is_trip_organizer() only, so a site admin who is not on the roster can freeze but
  // may be rejected on those writes; we deliberately do not add UI for them.
  // Folding in is organiser-only in the database, so it follows isTripOrganizer, not canManageTrip.
  const { canManageTrip, isTripOrganizer, isSiteAdmin } = useTripPermissions(trip)

  const isFrozen = !!trip.settlement_snapshot
  const mayRecordPayment = mayRecordByHand(user?.id, participants, { moneyLocked: !!tripWriteState(trip).moneyLocked })
  // An archived trip is read-only: no paying or recording is offered (confirming a payment already marked as paid still is).
  const { archived, moneyLocked } = tripWriteState(trip)
  // A currency the database cannot hold exactly: everything here can be read, nothing paid, frozen or carried over.
  const settleOff = settleUnavailable(trip.base_currency)

  // Receipts with items nobody has claimed: counted as the payer's own share until shared (balances.ts), and the
  // server refuses to freeze over them (the share/assign function is live), so the freeze opens a dialog first.
  const blockingReceipts = useMemo(() => findFreezeBlockingReceipts(expenses, trip.base_currency), [expenses, trip.base_currency])
  const noticeReceipts = useMemo(() => (isFrozen ? [] : receiptsForNotice(blockingReceipts, user?.id, canManageTrip)), [isFrozen, blockingReceipts, user?.id, canManageTrip])
  // Expenses with no exchange rate are left out of every balance. Freezing over them would suggest payments that miss them
  // (the server refuses too, hint `missing_rates`), so Freeze waits until each has a rate.
  const missingRateCount = useMemo(
    () => computeBalances(expenses, settlements, people.map((p) => p.userId), trip.base_currency, carryovers).expensesMissingRate.length,
    [expenses, settlements, people, trip.base_currency, carryovers]
  )
  const saving = useSavingPayment(trip.id)
  const freezeBlockedByMissingRates = missingRateCount > 0
  const legacySnapshot = useMemo(() => readLegacySnapshot(trip.settlement_snapshot), [trip.settlement_snapshot])

  const suggested = useMemo(
    () => (isFrozen ? [] : computeRemainingSuggestions(expenses, settlements, people, trip.base_currency, true, carryovers)),
    [expenses, settlements, people, trip.base_currency, isFrozen, carryovers]
  )

  // Pending (marked_paid) rows whose recorded amount no longer matches: unfrozen, what the live balances would suggest today
  // (an expense was edited after the payer marked it paid); frozen, the list that was frozen. Never auto-corrected; just
  // surfaced so an organizer can review before the payee confirms.
  const pendingMismatchByPair = useMemo(
    () => mismatchesNow({ expenses, settlements, people, baseCurrency: trip.base_currency, carryovers, snapshot: trip.settlement_snapshot }),
    [expenses, settlements, people, trip.base_currency, carryovers, trip.settlement_snapshot]
  )

  const nameById = Object.fromEntries(people.map((p) => [p.userId, p.left ? `${p.name}${LEFT_TRIP_SUFFIX}` : p.name]))
  // Short names for the freeze dialog (first name; a bit more only when two people share one, same rule as the claim screens).
  const shortNames = useMemo(() => displayNames(people.map((p) => ({ id: p.userId, fullName: p.name }))), [people])
  // "Ask Sam or Priya": who can freeze or unfreeze, by name.
  const organiserNames = participants.filter((p) => p.role === 'organizer' && p.active !== false && p.user_id !== user?.id).map((p) => shortNames.get(p.user_id)?.label ?? '')
  const shortNameOf = (id: string) => {
    const label = shortNames.get(id)?.label
    return label ? (people.find((p) => p.userId === id)?.left ? `${label}${LEFT_TRIP_SUFFIX}` : label) : (nameById[id] ?? 'Someone')
  }
  // Unfreezing leaves the old `suggested` rows in place until the next freeze replaces them: while unfrozen they are not current.
  const { current: currentSettlements, fromLastFreeze } = useMemo(() => partitionStaleSuggested(settlements, isFrozen), [settlements, isFrozen])

  const settleAllList = useMemo(
    () => buildSettleAllList(settlements, (id) => nameById[id] ?? 'Someone', trip.base_currency, gateOf, user?.id),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [settlements, trip.base_currency, people, expenses, carryovers, isFrozen, user?.id, isTripOrganizer, isSiteAdmin]
  )
  const onBehalfRecords = useMemo(() => onBehalfRecordsBySettlement(activityEntries), [activityEntries])
  // Who may legitimately have asked for a receipt: active organizers (the payer is checked per payment).
  const managerIds = useMemo(
    () => new Set<string>(participants.filter((p) => p.role === 'organizer' && p.active).map((p) => p.user_id)),
    [participants]
  )
  const noticeInfo = useMemo(() => paymentNoticeBySettlement(activityEntries, settlements, managerIds), [activityEntries, settlements, managerIds])
  const disputeOn = disputeSupported(settlements)
  const everythingSettled = isEverythingSettled(currentSettlements) && (isFrozen || suggested.length === 0)

  const recordOnBehalf = async (s: Settlement, to: 'marked_paid' | 'confirmed', listed?: SettleAllRow) => {
    if (!user) throw new Error('Not signed in')
    return settleOnBehalf.mutateAsync({
      settlement: s,
      to,
      actorId: user.id,
      payerName: nameById[s.from_user_id] ?? 'Someone',
      receiverName: nameById[s.to_user_id] ?? 'someone',
      batch: !!listed,
      listed: listed && { amount: listed.amount, disputed: listed.disputed },
    })
  }

  const handleOnBehalf = async (s: Settlement, action: OnBehalfAction) => {
    try {
      const res = await recordOnBehalf(s, action.to)
      showToast(
        res.logged
          ? { type: 'success', message: 'Payment recorded', description: 'Logged under your name.' }
          : { type: 'warning', message: 'Payment recorded', description: "It couldn't be written to the activity log." }
      )
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't record this payment", description: friendlyMessage(err) })
    }
  }

  /** Records the rows the person was shown, and no others: each only if it is still what they saw and still asked for (the database refuses one that moves meanwhile). */
  const handleSettleAll = async (shown: SettleAllRow[]) => {
    setSettleAllRunning(true)
    const outcome: BatchOutcome = { done: [], failed: [], skipped: [] }
    try {
      // Re-read first so each row is compared with the live one, not a stale screen.
      const fresh = await fetchSettlements(trip.id)
      queryClient.setQueryData(queryKeys.settlements(trip.id), fresh)
      const twins = largestGroup(unresolvedDuplicateGroups(fresh, trip.base_currency))
      if (twins) throw new Error(freezeBlockedByLookAlikes(twins))
      const money = { expenses, settlements: fresh, participantIds: participants.map((p) => p.user_id), baseCurrency: trip.base_currency, carryovers, frozen: isFrozen }
      for (const row of shown) {
        const now = fresh.find((r) => r.id === row.id)
        const reason = settleAllSkipReason(row, now, (id) => payGate(money, id), trip.base_currency)
        if (reason || !now) {
          outcome.skipped.push({ row, reason: reason ?? SKIPPED.gone })
          continue
        }
        try {
          const res = await recordOnBehalf(now, 'confirmed', row)
          if (res.changed) outcome.done.push(row.id)
          else outcome.skipped.push({ row, reason: SKIPPED.recorded })
        } catch (err) {
          if ((err as { hint?: string } | null)?.hint === 'payment_changed') outcome.skipped.push({ row, reason: SKIPPED.changed })
          else outcome.failed.push({ id: row.id, message: friendlyMessage(err) })
        }
      }
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't settle the payments", description: friendlyMessage(err) })
      setSettleAllRunning(false)
      return
    }
    setSettleAllRunning(false)
    setSettleAllOutcome(outcome)
    const summary = summariseBatch(outcome, settleAllList)
    showToast({ type: summary.tone, message: summary.message, description: summary.description })
    // Left open whenever something was left out: the message sends the person to the list.
    if (summary.notRecorded === 0) setSettleAllOpen(false)
  }

  // Same partition computeBalances/computeSuggestedPayments apply
  // internally -- recomputed here only to tell the user when folded rows
  // were EXCLUDED from the math (different currency, or a party no longer
  // on this trip). Money is never silently dropped.
  const carryoverPartition = useMemo(
    () => partitionCarryovers(carryovers, trip.base_currency, people.map((p) => p.userId)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [carryovers, trip.base_currency, participants]
  )

  /** The people a receipt's leftovers can go to: those tagged on it, else everyone currently on the trip. */
  const candidatesFor = (expenseId: string): ReceiptCandidate[] => {
    const e = expenses.find((x) => x.id === expenseId)
    const tagged = e?.participant_ids && e.participant_ids.length > 0 ? new Set(e.participant_ids) : null
    return people.filter((p) => !p.left && (!tagged || tagged.has(p.userId))).map((p) => ({ userId: p.userId, name: p.name }))
  }

  const tellFrozenBy = (by: string | null | undefined) => {
    setFreezeStepOpen(false)
    showToast({ type: 'info', message: `${by ? shortNameOf(by) : 'Somebody else'} froze the balances first. These are the payments listed.` })
  }

  /** The Freeze button: with unclaimed receipts (and the share function live) it opens the dialog instead of freezing. */
  const handleFreezeClick = () => {
    const gate = freezeGate(blockingReceipts)
    if (gate.kind === 'dialog') {
      setServerRefusedUnclaimed(false)
      setServerReport(null)
      setUnclaimedDialogOpen(true)
      return
    }
    setFreezeStepOpen(true)
  }

  /** After every receipt's leftovers were placed: re-read the expenses, then freeze on the fresh figures. */
  const handleLeftoversShared = async () => {
    await queryClient.refetchQueries({ queryKey: queryKeys.expenses(trip.id), exact: true })
    const fresh = queryClient.getQueryData<{ expenses: ExpenseWithDetails[] }>(queryKeys.expenses(trip.id))?.expenses ?? expenses
    if (findFreezeBlockingReceipts(fresh, trip.base_currency).length > 0) {
      showToast({ type: 'warning', message: 'Some receipts still have leftovers', description: 'Choose what happens to the rest, then try again.' })
      return
    }
    setUnclaimedDialogOpen(false)
    setFreezeStepOpen(true)
  }

  /** The server report's "Refresh": reload the expenses (claims) and settlements, then let the user try again from fresh figures. */
  const handleRefreshAfterRefusal = async () => {
    await Promise.all([
      queryClient.refetchQueries({ queryKey: queryKeys.expenses(trip.id), exact: true }),
      queryClient.refetchQueries({ queryKey: queryKeys.settlements(trip.id), exact: true }),
    ])
    const fresh = queryClient.getQueryData<{ expenses: ExpenseWithDetails[] }>(queryKeys.expenses(trip.id))?.expenses ?? expenses
    setServerReport(null)
    if (findFreezeBlockingReceipts(fresh, trip.base_currency).length === 0) {
      setUnclaimedDialogOpen(false)
      showToast({ type: 'info', message: 'Refreshed', description: 'Try freezing again.' })
    }
  }

  /** `fewest` is the choice made in the freeze step and `shown` the list it was showing. Nothing is written when the fresh list is another. */
  const handleFreeze = async (fewest: boolean, shown: string): Promise<'changed' | void> => {
    if (!user || freezingNow.current) return
    freezingNow.current = true
    setIsFreezing(true)
    try {
      // Re-read everything right now rather than trusting the cached lists: a second organiser or tab may have just marked a
      // payment paid, changed an expense or frozen already.
      const reread = (queryKey: readonly unknown[]) => queryClient.refetchQueries({ queryKey, exact: true }, { throwOnError: true })
      const [freshSettlements] = await Promise.all([
        fetchSettlements(trip.id),
        reread(queryKeys.tripDetail(trip.id)),
        reread(queryKeys.expenses(trip.id)),
        reread(queryKeys.settlementCarryovers(trip.id)),
      ])
      queryClient.setQueryData(queryKeys.settlements(trip.id), freshSettlements)
      const freshTrip = queryClient.getQueryData<Trip>(queryKeys.tripDetail(trip.id))
      // Frozen already: nothing is written, and the effect below says whose list this is (saying it here as well said it twice).
      if (freshTrip?.settlement_snapshot) return
      const twins = largestGroup(unresolvedDuplicateGroups(freshSettlements, trip.base_currency))
      if (twins) throw new Error(freezeBlockedByLookAlikes(twins))
      if (disputedPayments(freshSettlements).length > 0) throw new Error(DISPUTED_PAYMENT_PAUSE)

      const expensesNow = queryClient.getQueryData<{ expenses: ExpenseWithDetails[] }>(queryKeys.expenses(trip.id))?.expenses ?? expenses
      const carryoversNow = queryClient.getQueryData<SettlementCarryover[]>(queryKeys.settlementCarryovers(trip.id)) ?? carryovers
      const peopleNow = buildSettleUpPeople({ expenses: expensesNow, settlements: freshSettlements, carryovers: carryoversNow, baseCurrency: trip.base_currency, active: participants, all: allParticipants })
      // Payments already marked paid (or confirmed) are taken into account:
      // only what is STILL owed is suggested, so a freeze never re-creates a
      // payment the payer has already sent.
      const toInsert = computeRemainingSuggestions(expensesNow, freshSettlements, peopleNow, trip.base_currency, fewest, carryoversNow)
      if (freezeListKey(toInsert, trip.base_currency) !== shown) return 'changed'
      const { balances } = computeBalances(expensesNow, freshSettlements, peopleNow.map((p) => p.userId), trip.base_currency, carryoversNow)
      const balancesMinor = new Map(balances.map((b) => [b.userId, b.netBalanceMinor]))
      const snapshot = buildSnapshot(toInsert, peopleNow, balancesMinor, trip.base_currency, fewest)

      // One atomic write (snapshot + replace the 'suggested' rows).
      const written = await freezeSettlements.mutateAsync({
        snapshot,
        suggestions: buildFreezeSuggestions(toInsert, trip.base_currency),
        knownPaidIds: knownPaidIds(freshSettlements),
      })
      // Settle everything before anything is shown as done: the trip's freeze state, the new payment rows and the expenses (the Money
      // header reads its payments from the expenses query) must all be of the same generation, or the header briefly claims the
      // balances changed since they were frozen.
      await Promise.all([
        queryClient.refetchQueries({ queryKey: queryKeys.settlements(trip.id), exact: true }),
        queryClient.refetchQueries({ queryKey: queryKeys.expenses(trip.id), exact: true }),
        queryClient.refetchQueries({ queryKey: queryKeys.tripDetail(trip.id), exact: true }),
      ])
      setFreezeStepOpen(false)
      // The button that opened the step is gone with the freeze: what replaced it is read out.
      setTimeout(() => focusOn(document.querySelector<HTMLElement>('[data-focus="frozen"]')), 50)
      // The trip as read after the write says whose freeze stands: ours carries the time written into our snapshot.
      const stored = queryClient.getQueryData<Trip>(queryKeys.tripDetail(trip.id))
      const standing = stored?.settlement_snapshot as { created_at?: string } | null | undefined
      if (standing?.created_at && standing.created_at !== snapshot.created_at) {
        const by = stored?.settlement_snapshot_by
        showToast({ type: 'info', message: `${by ? shortNameOf(by) : 'Somebody else'} froze the balances just after you. Their list is the one that stands.` })
        return
      }
      // It replaced more (or fewer) proposals than were there a moment ago: somebody else froze just before. (The function returns
      // nothing that names the freeze it replaced, so one that replaced the same number is not noticed.)
      showToast(
        written.deletedSuggested !== freshSettlements.filter((s) => s.status === 'suggested').length
          ? { type: 'info', message: 'Somebody else froze the balances just before you. Your choice replaced theirs.' }
          : { type: 'success', message: 'Balances frozen. The list of who pays whom is ready.' }
      )
    } catch (err) {
      const overclaimed = isOverclaimedReceiptsError(err)
      if (isUnclaimedReceiptsError(err) && blockingReceipts.length > 0) {
        // The server's guard caught receipts the screen did not (or the list changed): same dialog, not an error toast.
        setFreezeStepOpen(false)
        setServerRefusedUnclaimed(true)
        setServerReport(null)
        setUnclaimedDialogOpen(true)
      } else if (overclaimed || isUnclaimedReceiptsError(err)) {
        // The server and the screen disagree (the screen has nothing to offer): never a bare error toast. Show what the server
        // reported, from the error's DETAIL, with a Refresh that reloads the latest claims.
        setFreezeStepOpen(false)
        setServerRefusedUnclaimed(true)
        setServerReport({ kind: overclaimed ? 'overclaimed' : 'unclaimed', items: parseServerReceiptDetail(err) })
        setUnclaimedDialogOpen(true)
      } else if (isMissingRatesError(err)) {
        const n = missingRatesCountFromError(err) ?? Math.max(1, missingRateCount)
        showToast({ type: 'warning', message: 'Some expenses have no exchange rate', description: missingRatesMessage(n) })
        await queryClient.refetchQueries({ queryKey: queryKeys.expenses(trip.id), exact: true })
      } else if (isStaleLedgerError(err)) {
        await Promise.all([
          queryClient.refetchQueries({ queryKey: queryKeys.expenses(trip.id), exact: true }),
          queryClient.refetchQueries({ queryKey: queryKeys.settlements(trip.id), exact: true }),
        ])
        showToast({ type: 'info', message: STALE_LEDGER_MESSAGE })
      } else {
        showToast({ type: 'error', message: "Couldn't freeze balances", description: describeWriteError(err) })
      }
    } finally {
      freezingNow.current = false
      setIsFreezing(false)
    }
  }

  // somebody else froze while the step was open: it goes, and they are told whose list this now is
  useEffect(() => {
    // `isFreezing`, not the ref: state is read at the same moment as `freezeStepOpen`, so a step this freeze has closed is never still seen open.
    if (freezeStepOpen && isFrozen && !isFreezing) tellFrozenBy(trip.settlement_snapshot_by)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [freezeStepOpen, isFrozen, isFreezing])

  const handleUnfreeze = async () => {
    if (!user || freezeBlockedByDuplicates || freezeBlockedByDisputes) return
    setIsUnfreezing(true)
    try {
      await unfreezeSettlements.mutateAsync()
      showToast({ type: 'info', message: 'Unfrozen. Expenses can be changed again.' })
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't unfreeze balances", description: describeWriteError(err) })
    } finally {
      setIsUnfreezing(false)
    }
  }

  const handleExportCsv = () => {
    const ledgerCsv = buildExpenseLedgerCsv(expenses, (id) => nameById[id] ?? id, trip.base_currency)
    const settlementCsv = buildSettlementSummaryCsv(
      settlements,
      (id) => nameById[id] ?? id,
      gateOf,
      (s) => canManageTrip || s.from_user_id === user?.id || s.to_user_id === user?.id,
      askable().map((p) => ({ ...p, from: nameById[p.from] ?? p.from, to: nameById[p.to] ?? p.to }))
    )
    downloadCsv(`${trip.name.replace(/\s+/g, '_')}_expense_ledger.csv`, ledgerCsv)
    downloadCsv(`${trip.name.replace(/\s+/g, '_')}_settlement_summary.csv`, settlementCsv)
  }

  // Payment details are read only here, and only for me and the people I still owe.
  const payeesQuery = usePayees(
    user
      ? [user.id, ...currentSettlements.filter((s) => s.from_user_id === user.id && s.status !== 'confirmed').map((s) => s.to_user_id), ...suggested.filter((t) => t.from === user.id).map((t) => t.to)]
      : []
  )
  const payees = payeesQuery.data
  const payeesFailed = loadView(payeesQuery) === 'failed'
  const online = useOnline()
  const savedAt = useSavedCopyAt()
  const noSignal = !online || savedAt !== null
  // A reminder says whether my details are in the app, so none is written until that is known (review 168 S1).
  const remindBlocked: Blocked | null =
    user && payees?.[user.id]
      ? null
      : noSignal
        ? { text: 'Needs signal' }
        : payeesFailed
          ? { text: "Couldn't load your payment details.", action: { label: 'Try again', onClick: () => void payeesQuery.refetch() } }
          : { text: 'Loading your payment details.' }

  const handleFoldInCarryover = async (candidate: (typeof carryoverCandidates)[number]) => {
    if (!user) return
    try {
      await createCarryover.mutateAsync(buildCarryover(candidate, user.id))
      showToast({ type: 'success', message: "Added to this trip's payments" })
    } catch (err) {
      // What is open on the other trip changed while this screen was up (paid there, or already brought over): the offers are read again and
      // the refusal's own sentence is said. 23505 is the one-line-per-trip-and-direction index, hit by a second organiser.
      const { code, hint } = err as { code?: string; hint?: string }
      const stale = code === '23505' || hint === 'already_carried' || hint === 'carry_more_than_owed'
      if (stale) await queryClient.invalidateQueries({ queryKey: ['carryoverCandidates'] })
      showToast({
        type: stale ? 'info' : 'error',
        message: "Couldn't add this balance",
        description: code === '23505' ? 'That balance has already been brought over. Remove it first to bring it over differently.' : friendlyMessage(err),
      })
    }
  }

  if (isLoading) {
    return <Skeleton variant="list" lines={4} />
  }
  if (loaded === 'failed') {
    return (
      <ExpenseFetchErrorState
        label="Settle up"
        onRetry={() => {
          void refetchExpenses()
          void refetchSettlements()
          void carried.query.refetch()
        }}
      />
    )
  }

  const myPayee = user ? payees?.[user.id] ?? EMPTY_PAYEE : EMPTY_PAYEE
  const mine = myPayee.handles
  const myDetails = [
    mine.monzo && `monzo.me/${mine.monzo}`,
    mine.paypal && `paypal.me/${mine.paypal}`,
    mine.revolut && `Revolut @${mine.revolut}`,
    mine.wise && `Wise ${mine.wise}`,
    mine.uk_sort_code && `Bank ${formatSortCode(mine.uk_sort_code)} ${mine.uk_account_number}`,
    mine.fps_id && `FPS ${mine.fps_id}`,
    mine.payme_link && 'PayMe link',
    ...myPayee.other.rails.map((r) => ({ label: r.label, value: r.value })),
    myPayee.other.notes,
  ].filter(Boolean) as (string | { label: string; value: string })[]
  const myChange = handleChangeLine(myPayee, 'You')

  const paymentOf = (userId: string, toUserId: string, amountMinor: number, currency: string, settlementId: string | null, method: string) => ({
    userId,
    tripId: trip.id,
    settlementId,
    toUserId,
    toName: nameById[toUserId] ?? 'them',
    amountMinor,
    currency,
    method,
    clientId: newExpenseClientId(),
  })

  /** The pay buttons for something I owe: a frozen payment row, or a suggestion not yet frozen. */
  const payPanel = (toUserId: string, amountMinor: number, currency: string, settlementId: string | null, permit: PayPermit | null) => {
    if (!user || archived || settleOff) return null
    if (!payees) return payeesFailed && !noSignal ? <p className="text-meta text-[var(--text-muted)]">Their payment details couldn't be loaded.</p> : null
    return (
      <PayOptions
        payee={payees[toUserId] ?? EMPTY_PAYEE}
        payeeName={nameById[toUserId] ?? 'them'}
        payeeShort={shortNames.get(toUserId)?.label}
        amountMinor={amountMinor}
        currency={currency}
        tripName={trip.name}
        payerName={nameById[user.id]}
        {...(permit ? { canPay: true as const, permit } : { canPay: false as const })}
        viewerOrganises={canManageTrip}
        onStart={(method) => startPayment(paymentOf(user.id, toUserId, amountMinor, currency, settlementId, method))}
        onRemember={() => rememberPayment(paymentOf(user.id, toUserId, amountMinor, currency, settlementId, 'Bank transfer'))} // copy-ok: the name of a way to pay
      />
    )
  }

  // Nobody is asked to hand back money that is only waiting to be confirmed (143 item 2).
  const held = new Set(people.map((p) => p.userId).filter((id) => gateOf(id).kind === 'held'))
  const myGate = user ? gateOf(user.id) : UNKNOWN_PAY_GATE
  const shortByIds = firstNames(allParticipants, participants)

  // The same sentence the Money header prints, from the same figures.
  const equation =
    user && expenses.length + settlements.length + carryovers.length > 0
      ? explainMoneyPosition({
            expenses,
            settlements,
            participantUserIds: participants.map((p) => p.user_id),
            currentUserId: user.id,
            baseCurrency: trip.base_currency,
            carryovers,
            frozen: isFrozen,
            inputsSettled,
            names: shortByIds,
            frozenReader: frozenReader({
              frozenBy: trip.settlement_snapshot_by,
              viewerId: user.id,
              canManage: canManageTrip,
              organiserIds: participants.filter((p) => p.role === 'organizer').map((p) => p.user_id),
              nameOf: (id) => shortByIds[id],
            }),
          })
      : null
  const position = equation ? buildMoneyPositionView(equation) : null
  const statement = settleStatement({ equation, view: position, frozen: isFrozen, paymentsDone: everythingSettled, ask: organiserNames.filter(Boolean).join(' or ') || null })

  // Payments waiting for my "Confirm received" come first; then what is still to be paid; then the record of what was.
  const toConfirm = currentSettlements.filter((s) => s.to_user_id === user?.id && s.status === 'marked_paid')
  // payments that look the same are one card with one question (143 item 4)
  const lookAlikes = lookAlikeCards(settlements, trip.base_currency, user?.id)
  const grouped = new Set(lookAlikes.flatMap((g) => g.rows.map((r) => r.id)))
  const alone = toConfirm.filter((s) => !grouped.has(s.id))
  const toPay = currentSettlements.filter((s) => s.status === 'suggested' && !held.has(s.from_user_id)).sort((a, b) => Number(b.from_user_id === user?.id) - Number(a.from_user_id === user?.id))
  const history = currentSettlements.filter((s) => s.status !== 'suggested' && !toConfirm.includes(s) && !grouped.has(s.id))
  const offered = suggested.filter((t) => !held.has(t.from))
  const myRowToPay = !archived && !settleOff && myGate.kind === 'pay' ? toPay.find((s) => s.from_user_id === user?.id) : undefined

  // What is still to be paid, whoever it is between: the listed payments when frozen, the suggested ones otherwise.
  const openPayments = isFrozen
    ? toPay.map((s) => ({ from: s.from_user_id, to: s.to_user_id, amount: Number(s.amount), currency: s.currency ?? trip.base_currency }))
    : offered.map((t) => ({ from: t.from, to: t.to, amount: t.amount, currency: trip.base_currency }))
  // without "(left the trip)": these words go into messages
  const firstName = (id: string) => shortNames.get(id)?.label ?? 'Someone'
  const today = formatDateShort(todayLocal())
  const settleLink = tripLink(trip.id, 'settle')

  /** The listed payments somebody may be asked for: what a message or a file says is still to pay. */
  const askable = () =>
    openPayments.flatMap((p) => {
      const permit = gateOf(p.from)
      return permit.kind === 'pay' ? [{ ...p, permit }] : []
    })
  // 141 P33 to P36: what the amount is made of is said where money I sent them is waiting inside it, or where they have paid part already.
  const reminderFor = (permit: PayPermit, fromId: string, amount: number, currency: string) => {
    const minor = toMinorUnits(amount, currency)
    const print = (m: number) => formatMoney(fromMinorUnits(m, currency), currency)
    const waitingFromMe = settlements.filter((s) => s.from_user_id === user?.id && s.to_user_id === fromId && s.status === 'marked_paid' && (s.currency ?? trip.base_currency) === currency)
    let lent: { owed: string; sent: string; day: string } | undefined
    if (waitingFromMe.length === 1) {
      const row = waitingFromMe[0]!
      const sent = toMinorUnits(row.amount, currency)
      const without = positions({ expenses, settlements: settlements.filter((s) => s.id !== row.id), participantIds: participants.map((p) => p.user_id), baseCurrency: trip.base_currency, carryovers, frozen: isFrozen })
      const debt = -(without.get(fromId) ?? 0)
      if (debt > 0 && debt + sent === minor) lent = { owed: print(debt), sent: print(sent), day: formatInstantDay(row.settled_at ?? row.created_at, deviceZone()) }
    }
    const paid = settlements
      .filter((s) => s.from_user_id === fromId && s.to_user_id === user?.id && s.status === 'confirmed' && (s.currency ?? trip.base_currency) === currency)
      .reduce((sum, s) => sum + toMinorUnits(s.amount, currency), 0)
    return reminderMessage(permit, { name: firstName(fromId), amount: formatMoney(amount, currency), trip: trip.name, link: settleLink, hasDetails: myDetails.length > 0, lent, seen: paid > 0 ? print(paid) : undefined })
  }
  // While something between us is uncertain nobody is chased (141 P36, P37).
  const holdReminder = (fromId: string) => {
    const theirs = settlements.filter((s) => s.from_user_id === fromId && s.to_user_id === user?.id && s.status === 'marked_paid')
    if (theirs.length === 0) return null
    if (theirs.some((s) => s.receipt_disputed_at) || gateOf(fromId).kind === 'onHold') return { line: null }
    const currency = theirs[0]!.currency ?? trip.base_currency
    const sum = fromMinorUnits(theirs.reduce((t, s) => t + toMinorUnits(s.amount, currency), 0), currency)
    return { line: `Check ${firstName(fromId)}'s ${formatMoney(sum, currency)} first.` }
  }
  const remind = (permit: PayPermit, fromId: string, amount: number, currency: string) =>
    setMessage({
      key: `remind:${fromId}`,
      title: `Remind ${firstName(fromId)}`,
      text: reminderFor(permit, fromId, amount, currency),
      intro: myDetails.length === 0 ? 'Add your payment details first, so they can see how to pay you.' : undefined,
    })
  const askToFreeze = () => setMessage({ key: 'freeze', title: 'Ask them', text: freezeRequestMessage({ trip: trip.name, link: settleLink, organisers: organiserNames.filter(Boolean) }) })
  const copyWhoPaysWhom = () => {
    // a payment the screen holds back is not put in a message either
    const payments = askable()
    const listed = openPayments.map((p) => ({ from: p.from, to: p.to, amount: p.amount, fromName: '', toName: '' }))
    const direct = computeRemainingSuggestions(expenses, settlements, people, trip.base_currency, false, carryovers)
    setMessage({
      key: 'who',
      title: 'Who pays whom',
      text: whoPaysWhomMessage({
        trip: trip.name,
        payments: payments.map((p) => ({ from: firstName(p.from), to: firstName(p.to), amount: formatMoney(p.amount, p.currency), permit: p.permit })),
        day: today,
        link: settleLink,
        combined: payments.some((p) => !!whyThisPerson({ suggested: listed, direct, viewerId: p.from, currency: trip.base_currency, firstName })),
      }),
    })
  }

  const why =
    openPayments.length > 0
      ? whyThisPerson({
          suggested: openPayments.map((p) => ({ from: p.from, to: p.to, amount: p.amount, fromName: '', toName: '' })),
          direct: computeRemainingSuggestions(expenses, settlements, people, trip.base_currency, false, carryovers),
          viewerId: user?.id,
          currency: trip.base_currency,
          firstName,
        })
      : null

  const involvesMe = (from: string, to: string) => from === user?.id || to === user?.id
  const myPayments = isFrozen ? toPay.filter((s) => involvesMe(s.from_user_id, s.to_user_id)) : []
  const otherRows = isFrozen ? toPay.filter((s) => !involvesMe(s.from_user_id, s.to_user_id)) : []
  const mySuggested = offered.filter((t) => involvesMe(t.from, t.to))
  const otherSuggested = offered.filter((t) => !involvesMe(t.from, t.to))
  const otherCount = isFrozen ? otherRows.length : otherSuggested.length
  const waiting = history.filter((s) => s.status === 'marked_paid')
  const received = history.filter((s) => s.status !== 'marked_paid')
  const listed = openPayments.length

  // With no connection the button is there and says "Needs signal": nothing is queued.
  const canSayPaid = !settleOff && !isFrozen && !archived && !!user && myGate.kind === 'pay' && mySuggested.some((t) => t.from === user.id)
  const sayPaid = (t: (typeof suggested)[number]) => {
    if (!user) return
    askAboutPayment(paymentOf(user.id, t.to, toMinorUnits(t.amount, trip.base_currency), trip.base_currency, null, 'Bank transfer')) // copy-ok: the name of a way to pay
    // the question is at the top of the sheet, and the row just tapped may be far below it: it takes the focus, which also has it read out
    setTimeout(() => {
      const question = document.querySelector<HTMLElement>('[aria-label="Did you pay?"]')
      question?.scrollIntoView?.({ block: 'center', behavior: scrollBehaviour() })
      focusOn(question)
    }, 50)
  }
  const suggestedNowMinor = isFrozen ? undefined : (toUserId: string) => offered.filter((t) => t.from === user?.id && t.to === toUserId).reduce((sum, t) => sum + toMinorUnits(t.amount, trip.base_currency), 0)

  const freezeBlocked = freezeBlockedByDuplicates > 0 || freezeBlockedByDisputes || freezeBlockedByMissingRates
  const showFreeze = !settleOff && !isFrozen && !archived && (suggested.length > 0 || freezeBlocked)
  const iPay = isFrozen ? toPay.filter((s) => s.from_user_id === user?.id).map((s) => s.to_user_id) : offered.filter((t) => t.from === user?.id).map((t) => t.to)
  const myPaymentHeld = myGate.kind === 'onHold'
  // nobody is invited to pay while a row of their own is on hold (triage A3)
  const canPayNow = iPay.length > 0 && myGate.kind === 'pay'
  const primary = settleUpPrimary({
    toConfirm: toConfirm.length > 0,
    payQuestion: !archived && !!pendingPayment,
    iOwe: owesByHeadline(equation?.headline.kind),
    canMarkPaid: !!myRowToPay,
    canSayPaid,
    // not while my own payment is held back: writing another one down is not the next thing to do
    canRecord: !settleOff && !moneyLocked && !myPaymentHeld && myGate.kind !== 'held',
    canFreezeAfterTrip: showFreeze && canManageTrip && suggested.length > 0 && !freezeBlocked && !!trip.end_date && trip.end_date < todayLocal(),
  })

  const showDuplicates = () => {
    const notice = document.getElementById('duplicate-payments')
    notice?.focus({ preventScroll: true })
    notice?.scrollIntoView({ block: 'center', behavior: scrollBehaviour() })
  }

  // Somebody who has left the trip, or deleted their account, can confirm and remove nothing: no sentence says they can.
  const canAct = (id: string) => participants.some((p) => p.user_id === id && p.active !== false && !isDeletedMember(p))

  const context: PaymentContext = {
    tripId: trip.id,
    baseCurrency: trip.base_currency,
    viewerId: user?.id,
    canManageTrip,
    roles: { organiser: isTripOrganizer, siteAdmin: isSiteAdmin },
    otherConfirmer: (from, to) => {
      const aside = (id: string) => id !== from && id !== to
      if ([...managerIds].some((id) => aside(id) && canAct(id))) return 'organiser'
      return participants.some((p) => aside(p.user_id) && canAct(p.user_id)) ? 'could-be-made' : 'none'
    },
    canAct,
    archived: !!archived,
    settleOff: !!settleOff,
    moneyLocked: !!moneyLocked,
    nameById,
    avatarOf: (id) => (allParticipants.find((p) => p.user_id === id) ?? participants.find((p) => p.user_id === id))?.user,
    onBehalfRecords,
    noticeInfo,
    activityEntries,
    managerIds,
    disputeOn,
    mismatches: pendingMismatchByPair,
    standOf: (from, to) => pendingStand({ expenses, settlements, participantIds: participants.map((p) => p.user_id), baseCurrency: trip.base_currency, carryovers, frozen: isFrozen }, from, to),
    gateOf,
    alikeOf: (id) => {
      const g = duplicatePayments.find((d) => d.rows.some((r) => r.id === id))
      if (!g) return null
      // said under the last of them on the screen
      const last = history.filter((s) => s.status === 'marked_paid' && g.rows.some((r) => r.id === s.id)).pop()
      return { count: g.rows.length, counted: countedOfGroup(g), received: g.rows.some((r) => r.status === 'confirmed'), speaks: last?.id === id }
    },
    firstName,
    holdReminder,
    receiverWordsOf: (s) =>
      user && inputsSettled
        ? receiverWords({
            expenses,
            settlements,
            carryovers,
            participantIds: participants.map((p) => p.user_id),
            baseCurrency: trip.base_currency,
            frozen: isFrozen,
            me: user.id,
            payment: s,
            sender: firstName(s.from_user_id),
            expectedNothing: pendingMismatchByPair.get(s.id) === 0,
            canDispute: disputeOn,
          })
        : null,
    behalfBusy: settleOnBehalf.isPending || settleAllRunning,
    onBehalf: handleOnBehalf,
    onMarkPaid: setMarkPaidTargetId,
    remindBlocked,
    onRemind: (s, permit) => remind(permit, s.from_user_id, Number(s.amount), s.currency ?? trip.base_currency),
    onConfirm: (s) => {
      const label = `${nameById[s.from_user_id] ?? 'Someone'} → ${nameById[s.to_user_id] ?? 'someone'}` // design-ok: the activity log's wording, not this screen's
      return updateStatus.mutate(
        { settlementId: s.id, status: 'confirmed' },
        {
          // Bug #8: this used to fire unconditionally alongside the mutate call instead of gated on its success, so the activity
          // feed could record "confirmed" even when the write was silently rejected by RLS.
          onSuccess: () => logTypedActivity({ verb: 'settlement_confirmed', entity: { type: 'settlement', id: s.id, label } }),
          onError: (err) => showToast({ type: 'error', message: "Couldn't confirm payment", description: friendlyMessage(err) }),
        }
      )
    },
    payPanel,
  }

  // A finished trip that is not square gets the three steps, and the freeze controls move into the second.
  const ended = !!trip.end_date && trip.end_date < todayLocal()
  const unsettledRows = currentSettlements.filter((s) => s.status !== 'confirmed')
  const closing = ended && !archived && (suggested.length > 0 || unsettledRows.length > 0 || blockingReceipts.length > 0)
  const confirmedCount = currentSettlements.filter((s) => s.status === 'confirmed').length
  const freezeControls = (bare: boolean) => (
    <FreezeSection
      bare={bare}
      readerPays={canPayNow && myGate.kind === 'pay' ? myGate : null}
      canManageTrip={canManageTrip}
      organiserNames={organiserNames}
      onAskThem={askToFreeze}
      filled={primary === 'freeze'}
      onFreeze={handleFreezeClick}
      freezing={isFreezing}
      disabled={suggested.length === 0}
      reasons={[
        freezeBlockedByMissingRates ? missingRatesMessage(missingRateCount) : null,
        canManageTrip && freezeBlockedByDuplicates ? freezeBlockedByLookAlikes(freezeBlockedByDuplicates) : null,
      ]}
      blockedByDisputes={canManageTrip && freezeBlockedByDisputes}
      onShowDisputed={showFirstDisputed}
      onShowDuplicates={canManageTrip && freezeBlockedByDuplicates ? showDuplicates : null}
    />
  )

  return (
    <div ref={holdFocus} className="space-y-6">
      {position && (
        <div className="space-y-1">
          <p data-focus-next="" className={`text-balance break-words ${position.tone === 'waiting' ? 'text-heading' : 'text-title tabular-nums'} ${position.tone === 'owed' ? 'text-[var(--text-success)]' : 'text-[var(--text-primary)]'}`}>
            {statement.headline}
          </p>
          {statement.lines.map((line) => (
            <Note key={line}>{line}</Note>
          ))}
        </div>
      )}

      {settleOff && <Banner tone="warn">{settleOff}</Banner>}

      {/* Directly under what you owe, before the suggested payments, so it is on the first screen. */}
      {primary === 'record' && mayRecordPayment && (
        <Button write fullWidth isLoading={saving} onClick={() => setRecordOpen(true)}>
          Record a payment
          {saving && <span className="sr-only"> {SAVING_PAYMENT}</span>}
        </Button>
      )}

      {(lookAlikes.length > 0 || alone.length > 0) && (
        <div className="space-y-3">
          {lookAlikes.map((g, i) => (
            <Card key={g.key}>
              <LookAlikeCard
                id={canManageTrip || i > 0 ? undefined : 'duplicate-payments'}
                anchor
                tripId={trip.id}
                group={g}
                payerName={firstName(g.from)}
                receiverName={firstName(g.to)}
                primary={primary === 'confirm' && i === 0}
                canDispute={disputeOn}
              />
            </Card>
          ))}
          {alone.map((s, i) => (
            <Card key={s.id} noPadding>
              <PaymentCard s={s} context={context} variant="confirm" filled={primary === 'confirm' && i === 0 && lookAlikes.length === 0} />
            </Card>
          ))}
        </div>
      )}

      {!archived && <PayReturnPrompt tripId={trip.id} userId={user?.id} primary={primary === 'question'} suggestedNowMinor={suggestedNowMinor} />}

      {closing && (
        <ClosingCard
          receiptsLeft={blockingReceipts.length}
          firstClaimCode={blockingReceipts.find((r) => r.claimCode)?.claimCode ?? null}
          frozen={isFrozen}
          freeze={showFreeze ? freezeControls(true) : null}
          paymentsDone={confirmedCount}
          paymentsTotal={confirmedCount + waiting.length + toConfirm.length + listed}
        />
      )}

      {leftPeople.length > 0 && (
        <Banner>
          {leftPeople.map((p) => p.name).join(', ')} left the trip. Their expenses and payments below still count, so the sums stay complete.
        </Banner>
      )}

      {legacySnapshot && !isFrozen && <Banner>An earlier payment was recorded for this trip (legacy).</Banner>}

      {isFrozen && (
        <FrozenSection
          archived={!!archived}
          plain={openPayments.length === 0 || !!position?.stale}
          canManageTrip={canManageTrip}
          organiserNames={organiserNames}
          onUnfreeze={handleUnfreeze}
          unfreezing={isUnfreezing}
          blockedByDuplicates={freezeBlockedByDuplicates}
          blockedByDisputes={freezeBlockedByDisputes}
          onShowDisputed={showFirstDisputed}
          settleAll={
            canOfferSettleAll({ canManageTrip, isFrozen, unfinishedCount: settleAllList.count })
              ? () => {
                  setSettleAllOutcome(null)
                  setSettleAllOpen(true)
                }
              : null
          }
        />
      )}

      <UnclaimedReceiptsNotice receipts={noticeReceipts} canManageTrip={canManageTrip} />

      <DuplicatePaymentsNotice
        // whoever has the card with the question, and cannot take one off, is not told the same thing twice
        groups={canManageTrip ? duplicatePayments : duplicatePayments.filter((g) => !lookAlikes.some((card) => card.key === g.key))}
        canRemove={canManageTrip}
        tripId={trip.id}
        baseCurrency={trip.base_currency}
        nameOf={(id) => nameById[id] ?? 'Someone'}
        viewerId={user?.id}
        shortNameOf={firstName}
        askedAbove={new Set(lookAlikes.map((g) => g.key))}
      />

      {statement.showSettled && (
        <Banner tone="success" title="Everything is settled">
          Every payment has been paid and received.
        </Banner>
      )}

      {suggested.length === 0 && !isFrozen && !everythingSettled && (
        <Card>
          <p className="text-body font-semibold text-[var(--text-primary)]">Everyone is all square</p>
          <p className="text-meta text-[var(--text-muted)]">
            {currentSettlements.some((s) => s.status === 'marked_paid')
              ? 'Everything owed has been sent. Some payments are not confirmed yet.'
              : 'Nobody owes anybody anything right now.'}
          </p>
        </Card>
      )}

      {(listed > 0 || waiting.length > 0) && (
        <Section title={listed > 0 ? 'Who pays whom' : 'Not confirmed yet'} count={listed > 0 ? listed : waiting.length}>
          {/* only to somebody with something to pay now: not to who is owed or square, nor above a payment held back as recorded twice */}
          {!isFrozen && !archived && !settleOff && canPayNow && myGate.kind === 'pay' && <p className="pb-2 text-meta text-[var(--text-muted)]">{payNowNote(myGate)}</p>}
          {why && (
            <div className="pb-2">
              <p className="pb-2 text-body text-[var(--text-secondary)]">{why.sentence}</p>
              <Card noPadding>
                <Disclosure title="What you'd pay person by person">
                  {why.without.map((w) => (
                    <Row key={`${w.userId}:${w.theyPayMe}`} title={w.theyPayMe ? `${w.name} would pay you` : w.name} trailing={formatMoney(w.amount, trip.base_currency)} />
                  ))}
                </Disclosure>
              </Card>
            </div>
          )}
          <Card noPadding className="overflow-clip!">
            <div className="divide-y divide-[var(--border-subtle)]">
              {isFrozen ? (
                myPayments.map((s) => <PaymentCard key={s.id} s={s} context={context} filled={primary === 'mark_paid' && s.id === myRowToPay?.id} />)
              ) : (
                <SuggestedRows
                  suggested={mySuggested}
                  context={context}
                  onPaid={canSayPaid ? sayPaid : null}
                  saving={saving}
                  filled={primary === 'paid_this'}
                  remindBlocked={remindBlocked}
                  onRemind={archived ? undefined : (t, permit) => remind(permit, t.from, t.amount, trip.base_currency)}
                />
              )}
              {waiting.map((s) => (
                <PaymentCard key={s.id} s={s} context={context} filled={false} />
              ))}
              {otherCount > 0 && (
                <Disclosure title={`${otherCount} other ${otherCount === 1 ? 'payment' : 'payments'}`} defaultOpen={otherRows.some((s) => s.id === initialConfirmId)}>
                  <div className="divide-y divide-[var(--border-subtle)]">
                    {isFrozen ? otherRows.map((s) => <PaymentCard key={s.id} s={s} context={context} filled={false} />) : <SuggestedRows suggested={otherSuggested} context={context} />}
                  </div>
                </Disclosure>
              )}
            </div>
          </Card>
        </Section>
      )}

      {isFrozen && (
        <WaitingListed
          rows={currentSettlements.filter((s) => s.status === 'suggested' && held.has(s.from_user_id))}
          viewerId={user?.id}
          nameOf={firstName}
          settlements={settlements}
        />
      )}

      {fromLastFreeze.length > 0 && (
        <p className="text-meta text-[var(--text-muted)]" role="status">
          {PREVIOUS_FREEZE_LABEL}
        </p>
      )}

      {showFreeze && !closing && freezeControls(false)}

      {received.length > 0 && (
        <Section title="Payments" count={received.length}>
          <Card noPadding>
            <div className="divide-y divide-[var(--border-subtle)]">
              {received.map((s) => (
                <PaymentCard key={s.id} s={s} context={context} filled={false} />
              ))}
            </div>
          </Card>
        </Section>
      )}

      <CarriedOver
        carryovers={carryovers}
        excluded={carryoverPartition}
        viewerId={user?.id}
        held={!!user && held.has(user.id)}
        nameOf={(id) => nameById[id] ?? 'Someone'}
      />

      <Card noPadding>
        {askable().length > 0 && <Row title="Copy who pays whom" onClick={copyWhoPaysWhom} aria-haspopup="dialog" />}
        {mayRecordPayment && !settleOff && primary !== 'record' && <Row write title="Record a payment" blocked={saving ? { text: SAVING_PAYMENT } : null} onClick={() => setRecordOpen(true)} aria-haspopup="dialog" />}
        {user && <Row title="My statement" onClick={() => setStatementOpen(true)} aria-haspopup="dialog" />}
        <Row
          title="My payment details"
          meta={
            !payees ? (
              noSignal ? "Payment details aren't kept on this phone. They show when you're back online." : payeesFailed ? "Couldn't load your payment details." : <Skeleton variant="text" lines={1} width={160} className="py-1" />
            ) : myDetails.length === 0 ? (
              openPayments.some((p) => p.to === user?.id) ? 'Add these so people know how to pay you.' : 'None added.'
            ) : (
              <>
                {myDetails.map((line, i) => (
                  <span key={i} className="block break-words">
                    {typeof line === 'string' ? <PayText text={line} /> : <PayLine label={line.label} value={line.value} />}
                  </span>
                ))}
                {myChange && <span className="block">{myChange.text.replace("they'd", "you'd")}</span>}
              </>
            )
          }
          onClick={archived || (!payees && noSignal) ? undefined : () => setPaymentDetailsOpen(true)}
          aria-haspopup={archived || (!payees && noSignal) ? undefined : 'dialog'}
        />
        {!moneyLocked && carryoverCandidates.length > 0 && (
          <OtherTripsDisclosure candidates={carryoverCandidates} canFold={isTripOrganizer && !settleOff} folding={createCarryover.isPending} onFold={handleFoldInCarryover} />
        )}
        <Row title="Export CSV" onClick={handleExportCsv} chevron={false} />
      </Card>

      <RecordPaymentSheet isOpen={recordOpen} onClose={() => setRecordOpen(false)} tripId={trip.id} baseCurrency={trip.base_currency} frozen={isFrozen} />
      {user && (
        <StatementSheet
          isOpen={statementOpen}
          onClose={() => setStatementOpen(false)}
          trip={trip}
          forUserId={user.id}
          forName={allParticipants.find((p) => p.user_id === user.id)?.user?.full_name ?? 'you'}
        />
      )}

      {message && <ShareMessageSheet key={message.key} title={message.title} message={message.text} intro={message.intro} secrets={secrets} onClose={() => setMessage(null)} />}

      <PaymentDetailsSheet isOpen={paymentDetailsOpen} onClose={() => setPaymentDetailsOpen(false)} />

      <SettleAllDialog
        isOpen={settleAllOpen}
        onClose={() => setSettleAllOpen(false)}
        list={settleAllList}
        anotherOrganiser={settleAllList.ownTo.every((to) => [...managerIds].some((id) => id !== to && id !== user?.id && canAct(id)))}
        receiverGone={!settleAllList.ownTo.every(canAct)}
        isWorking={settleAllRunning}
        outcome={settleAllOutcome}
        onConfirm={handleSettleAll}
      />

      {freezeStepOpen && !isFrozen && (
        <FreezeStep
          onClose={() => setFreezeStepOpen(false)}
          listFor={(fewest) => computeRemainingSuggestions(expenses, settlements, people, trip.base_currency, fewest, carryovers)}
          currency={trip.base_currency}
          viewerId={user?.id}
          nameOf={shortNameOf}
          freezing={isFreezing}
          held={held}
          settlements={settlements}
          blocked={freezeBlockedByMissingRates ? missingRatesMessage(missingRateCount) : freezeBlockedByDuplicates ? freezeBlockedByLookAlikes(freezeBlockedByDuplicates) : freezeBlockedByDisputes ? DISPUTED_PAYMENT_PAUSE : null}
          onFreeze={handleFreeze}
        />
      )}

      <FreezeUnclaimedDialog
        isOpen={unclaimedDialogOpen}
        onClose={() => setUnclaimedDialogOpen(false)}
        receipts={blockingReceipts}
        viewerId={user?.id}
        nameOf={shortNameOf}
        candidatesFor={candidatesFor}
        onAllShared={handleLeftoversShared}
        serverRefused={serverRefusedUnclaimed}
        serverReport={serverReport}
        onRefresh={handleRefreshAfterRefusal}
        currencyOf={(id) => expenses.find((x) => x.id === id)?.currency ?? trip.base_currency}
      />

      <MarkPaidSheet
        isOpen={!!markPaidTarget}
        onClose={() => setMarkPaidTargetId(null)}
        settlement={markPaidTarget}
        tripId={trip.id}
        toName={markPaidTarget ? nameById[markPaidTarget.to_user_id] ?? 'them' : ''}
      />
    </div>
  )
}
