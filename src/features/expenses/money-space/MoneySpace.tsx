import { useEffect, useMemo, useRef, useState } from 'react'
import { onlineManager } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Button, Card, Modal, Section, Skeleton } from '../../../components/ui'
import { PaymentToConfirmCard } from './PaymentToConfirmCard'
import { QuickCaptureSheet } from '../quick-capture/QuickCaptureSheet'
import { KeptExpensesRow } from '../quick-capture/KeptExpensesRow'
import { ADD_EXPENSE_LABEL } from '../quick-capture/addExpenseEntry'
import { ExpenseDetailSheet } from '../expenses-tab/ExpenseDetailSheet'
import { disputeSupported, isDisputed } from '../settle-up/paymentDispute'
import { computePendingMismatches, computeSuggestedPayments } from '../settle-up/settleUpLogic'
import { buildSettleUpPeople } from '../settle-up/settleUpPeople'
import { useAuth } from '../../../hooks/useAuth'
import { useTripPermissions } from '../../../hooks/useTripPermissions'
import { useExpenses } from '../../../lib/queries/useExpenses'
import { useSettlementCarryovers } from '../../../lib/queries/useSettlements'
import { useParticipants, useAllParticipants } from '../../../lib/queries/useTrip'
import { effectiveTripStage } from '../../../lib/tripStage'
import { MoneyPositionHeader } from './MoneyPositionHeader'
import { useMoneyInputsSettled } from './useMoneyInputsSettled'
import { MoneyFilterChips } from './MoneyFilterChips'
import { ExpenseFeed } from '../expenses-tab/ExpenseFeed'
import { ExpenseEditorWizard } from '../editor/ExpenseEditorWizard'
import { SettleUpTab } from '../settle-up/SettleUpTab'
import { PayReturnPrompt } from '../settle-up/pay/PayReturnPrompt'
import { usePendingPayment } from '../settle-up/pay/pendingPayment'
import { tripWriteState } from '../../trip-lifecycle/lib/tripWritable'
import { RecordPaymentSheet } from '../settle-up/RecordPaymentSheet'
import { MySpendingTab } from '../my-spending/MySpendingTab'
import { EMPTY_FILTERS, applyExpenseFilters } from '../expenses-tab/ExpenseFilters'
import { applySettlementFilters, groupMoneyFeedByDay, isFeedSettlement } from '../lib/settlementFeed'
import { ExpenseFetchErrorState } from '../components/ExpenseFetchErrorState'
import type { Trip } from '../../../types'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'

export interface MoneySpaceProps {
  trip: Trip
  /**
   * Legacy ?tab= deep links for money sub-tabs land here — 'settle-up' opens
   * the pushed Settle-up screen, 'my-spending' opens My Spending, anything
   * else (or undefined) is just the feed (UX_REDESIGN.md Part 4 #1's
   * back-compat requirement).
   */
  initialScreen?: 'settle-up' | 'my-spending' | null
  /** `?open=payment:<id>` for the receiver: Settle up opens scrolled to that payment's confirm row. */
  initialConfirmId?: string | null
}

/**
 * Money: a payment waiting for you to confirm, then what you owe, then every expense (filters, days newest first). Settle up
 * and "What you paid and owe" are sheets over it, and so is adding or opening an expense.
 */
export function MoneySpace({ trip, initialScreen = null, initialConfirmId = null }: MoneySpaceProps) {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { canManageTrip } = useTripPermissions(trip)
  const { data, isLoading, isError, refetch } = useExpenses(trip.id)
  const { data: participants = [] } = useParticipants(trip.id)
  const { data: allParticipants = [] } = useAllParticipants(trip.id)
  const { data: carryovers = [] } = useSettlementCarryovers(trip.id)
  const inputsSettled = useMoneyInputsSettled(trip.id)
  const pendingPayment = usePendingPayment(trip.id, user?.id)

  const [filters, setFilters] = useState(EMPTY_FILTERS)
  const [editorOpen, setEditorOpen] = useState(false)
  const [adding, setAdding] = useState(false)
  const [addKey, setAddKey] = useState(0)
  const [reading, setReading] = useState<ExpenseWithDetails | null>(null)
  const [editingExpense, setEditingExpense] = useState<ExpenseWithDetails | null>(null)
  const [editorKey, setEditorKey] = useState(0)
  const [settleUpOpen, setSettleUpOpen] = useState(initialScreen === 'settle-up')
  const [focusDuplicates, setFocusDuplicates] = useState(false)
  const [mySpendingOpen, setMySpendingOpen] = useState(initialScreen === 'my-spending')

  const expenses = useMemo(() => data?.expenses ?? [], [data])
  const settlements = useMemo(() => data?.settlements ?? [], [data])
  const isFrozen = !!trip.settlement_snapshot
  // Archived or frozen: the database takes no new or changed expense, claim or hand-recorded payment.
  const { archived, moneyLocked } = tripWriteState(trip)
  const filtered = useMemo(() => applyExpenseFilters(expenses, filters), [expenses, filters])
  // Settlements interleave into the feed as first-class P2P transactions
  // ('suggested' proposals excluded; 'marked_paid' shown as pending), so
  // mid-trip payments are visible where they happened, not only in Settle up.
  const filteredSettlements = useMemo(
    () => applySettlementFilters(settlements.filter(isFeedSettlement), filters, trip.base_currency),
    [settlements, filters, trip.base_currency]
  )
  const grouped = useMemo(() => groupMoneyFeedByDay(filtered, filteredSettlements), [filtered, filteredSettlements])
  // People who have left are still named on what they paid.
  const participantsByUserId = useMemo(() => Object.fromEntries([...allParticipants, ...participants].map((p) => [p.user_id, p])), [allParticipants, participants])
  // Somebody says they paid you (and you have not said it hasn't arrived): that comes first.
  const toConfirm = settlements.filter((s) => s.status === 'marked_paid' && s.to_user_id === user?.id && !isDisputed(s))
  const nameOf = (id: string) => participantsByUserId[id]?.user.full_name || participantsByUserId[id]?.user.email || 'Someone'

  // What Settle up would suggest now, to say when a payment waiting here no longer matches it (the same sum as on Settle up).
  const mismatches = useMemo(() => {
    if (toConfirm.length === 0 || !inputsSettled) return new Map<string, number>()
    const people = buildSettleUpPeople({ expenses, settlements, carryovers, baseCurrency: trip.base_currency, active: participants, all: allParticipants })
    return computePendingMismatches(settlements, computeSuggestedPayments(expenses, settlements, people, trip.base_currency, true, carryovers), trip.base_currency)
  }, [toConfirm.length, inputsSettled, expenses, settlements, carryovers, trip.base_currency, participants, allParticipants])

  // An expense is edited against the version the editor opens on, so it never opens on the cached list: the person's own claim, answer or leftover
  // share (here, on Who had what, or from an email link) may have moved it since, and their first save would then be refused as somebody else's change.
  // Offline, or if the read fails, the copy on screen is used: the database still refuses a stale save.
  const [opening, setOpening] = useState(false)
  const latestRequest = useRef(0)
  const openExpense = async (expense: { id: string }) => {
    const request = ++latestRequest.current
    const listed = expenses.find((e) => e.id === expense.id)
    if (moneyLocked) return setReading(listed ?? null)
    setOpening(true)
    const rows = onlineManager.isOnline() ? (await refetch()).data?.expenses ?? expenses : expenses
    if (request !== latestRequest.current) return
    setOpening(false)
    const found = rows.find((e) => e.id === expense.id)
    if (!found) return
    setEditingExpense(found)
    setEditorKey((k) => k + 1)
    setEditorOpen(true)
  }

  // ?editExpense=<id> (from "Edit items" on Who had what) opens that expense in the editor once the list has loaded.
  const editRequest = searchParams.get('editExpense')
  useEffect(() => {
    if (!editRequest || !data) return
    void openExpense({ id: editRequest })
    const next = new URLSearchParams(searchParams)
    next.delete('editExpense')
    setSearchParams(next, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editRequest, data])

  const [recordOpen, setRecordOpen] = useState(false)

  // "Did you pay?" holds the filled button unless a payment is waiting for you to confirm.
  const asking = !archived && !!pendingPayment && toConfirm.length === 0

  const openAdd = () => {
    latestRequest.current++ // an edit still being fetched must not open over the new expense
    setOpening(false)
    setAddKey((k) => k + 1)
    setAdding(true)
  }

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton variant="card" height={220} />
        <Card>
          <Skeleton variant="list" lines={4} />
        </Card>
      </div>
    )
  }

  if (isError) {
    return <ExpenseFetchErrorState label="expenses" onRetry={() => refetch()} />
  }

  return (
    <div className="space-y-6">
      {/* Back from a banking app after a reload: ask here too, not only inside Settle up. */}
      {!settleUpOpen && !archived && <PayReturnPrompt tripId={trip.id} userId={user?.id} primary={asking} />}

      {toConfirm.map((s, i) => (
        <PaymentToConfirmCard
          key={s.id}
          tripId={trip.id}
          settlement={s}
          payerName={nameOf(s.from_user_id)}
          receiverName={nameOf(s.to_user_id)}
          baseCurrency={trip.base_currency}
          primary={i === 0}
          canDispute={disputeSupported(settlements)}
          mismatch={mismatches.get(s.id)}
        />
      ))}

      <KeptExpensesRow trip={trip} />

      <MoneyPositionHeader
        expenses={expenses}
        settlements={settlements}
        carryovers={carryovers}
        participants={participants}
        allParticipants={allParticipants}
        currentUserId={user?.id}
        baseCurrency={trip.base_currency}
        frozen={isFrozen}
        inputsSettled={inputsSettled}
        settleIsSecondary={toConfirm.length > 0 || asking}
        tripOver={!archived && effectiveTripStage(trip) === 'trip_completed'}
        onRecordPayment={moneyLocked ? null : () => setRecordOpen(true)}
        onSettleUp={() => {
          setFocusDuplicates(false)
          setSettleUpOpen(true)
        }}
        onSeeDuplicates={() => {
          setFocusDuplicates(true)
          setSettleUpOpen(true)
        }}
        onSeeMyBreakdown={() => setMySpendingOpen(true)}
      />

      {opening && (
        <p role="status" className="fixed inset-x-0 bottom-24 z-30 mx-auto w-fit rounded-badge bg-[var(--surface-sheet)] px-4 py-2 text-meta text-[var(--text-secondary)] shadow-float">
          Opening the expense…
        </p>
      )}

      <Section
        title="Expenses"
        action={
          !moneyLocked && expenses.length + settlements.length > 0 ? (
            <Button write variant="secondary" size="sm" onClick={openAdd}>
              {ADD_EXPENSE_LABEL}
            </Button>
          ) : undefined
        }
      >
        <div className="space-y-3 pt-2">
          {expenses.length + settlements.length > 0 && <MoneyFilterChips filters={filters} onChange={setFilters} currentUserId={user?.id} />}
          {grouped.length === 0 && expenses.length + settlements.filter(isFeedSettlement).length > 0 ? (
            <p className="py-4 text-center text-body text-[var(--text-muted)]">Nothing matches that filter.</p>
          ) : (
            <ExpenseFeed
              key={JSON.stringify(filters)}
              grouped={grouped}
              participantsByUserId={participantsByUserId}
              baseCurrency={trip.base_currency}
              currentUserId={user?.id}
              tripStartDate={trip.start_date}
              tripEndDate={trip.end_date}
              onOpen={(e) => void openExpense(e)}
              onOpenClaim={(code) => navigate(`/claim/${code}`)}
              locked={!!moneyLocked}
              onAddExpense={moneyLocked ? undefined : openAdd}
              canManage={canManageTrip}
            />
          )}
        </div>
      </Section>

      {/* Frozen while it is open: the sheet stays and says why. */}
      {adding && !archived && (
        <QuickCaptureSheet key={addKey} isOpen onClose={() => setAdding(false)} trip={trip} participants={participants} allExpenses={expenses} />
      )}
      <ExpenseDetailSheet
        expense={reading}
        participantsByUserId={participantsByUserId}
        baseCurrency={trip.base_currency}
        currentUserId={user?.id}
        onClose={() => setReading(null)}
      />
      <ExpenseEditorWizard
        key={editorKey}
        isOpen={editorOpen && !archived}
        onClose={() => setEditorOpen(false)}
        trip={trip}
        participants={participants}
        allExpenses={expenses}
        draftOwnerId={user?.id}
        editingExpense={editingExpense}
      />

      {/* Settle up — pushed screen (plan §4 #4), not a tab. */}
      <Modal isOpen={settleUpOpen} onClose={() => setSettleUpOpen(false)} size="xl" title="Settle up">
        <SettleUpTab trip={trip} initialConfirmId={initialConfirmId ?? undefined} focusDuplicates={focusDuplicates} />
      </Modal>

      <RecordPaymentSheet isOpen={recordOpen && !archived} onClose={() => setRecordOpen(false)} tripId={trip.id} baseCurrency={trip.base_currency} frozen={isFrozen} />

      {/* What you paid and owe: from "See what's in it", over the sum. */}
      <Modal isOpen={mySpendingOpen} onClose={() => setMySpendingOpen(false)} size="xl" title="What you paid and owe">
        <MySpendingTab trip={trip} />
      </Modal>
    </div>
  )
}
