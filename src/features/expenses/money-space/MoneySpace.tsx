import { useEffect, useMemo, useRef, useState } from 'react'
import { onlineManager } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Modal, Skeleton } from '../../../components/ui'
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
 * MoneySpace (UX_REDESIGN.md Part 4 "Money: balance-first, no inner tabs"):
 * one screen — position header, filter chips, day-grouped feed — with
 * Settle-up rendered as a STATE card (prominent when balances are frozen or
 * the trip has completed) rather than a tab, and My Spending reached only by
 * "see my breakdown" from the position header. Both push as full-screen
 * sheets built from the SAME SettleUpTab/MySpendingTab components v2.0
 * shipped (Money internals unchanged per UX_REDESIGN.md §3/Part 4 — only
 * the hub chrome around them changes). The old inner tab strip (ExpensesTab
 * + EXPENSE_TAB_CONFIGS) has been removed as dead code — this component is
 * the only Money surface now.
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

  const [filters, setFilters] = useState(EMPTY_FILTERS)
  const [editorOpen, setEditorOpen] = useState(false)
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
  const effectiveStage = effectiveTripStage(trip)
  // Settle-up as a STATE (plan §4 #4): the card is prominent whenever
  // there's an active settlement flow to finish — balances frozen (a
  // suggestion round is in progress) or the trip has effectively completed
  // (settling up is the natural next step) — not merely "some balance
  // exists" (that's every trip, every day).
  const settleUpIsProminent = isFrozen || effectiveStage === 'trip_completed'

  const filtered = useMemo(() => applyExpenseFilters(expenses, filters), [expenses, filters])
  // Settlements interleave into the feed as first-class P2P transactions
  // ('suggested' proposals excluded; 'marked_paid' shown as pending), so
  // mid-trip payments are visible where they happened, not only in Settle up.
  const filteredSettlements = useMemo(
    () => applySettlementFilters(settlements.filter(isFeedSettlement), filters, trip.base_currency),
    [settlements, filters, trip.base_currency]
  )
  const grouped = useMemo(() => groupMoneyFeedByDay(filtered, filteredSettlements), [filtered, filteredSettlements])
  const participantsByUserId = useMemo(() => Object.fromEntries(participants.map((p) => [p.user_id, p])), [participants])

  // An expense is edited against the version the editor opens on, so it never opens on the cached list: the person's own claim, answer or leftover
  // share (here, on Who had what, or from an email link) may have moved it since, and their first save would then be refused as somebody else's change.
  // Offline, or if the read fails, the copy on screen is used: the database still refuses a stale save.
  const [opening, setOpening] = useState(false)
  const latestRequest = useRef(0)
  const openEdit = async (expense: { id: string }) => {
    const request = ++latestRequest.current
    setOpening(true)
    const rows = onlineManager.isOnline() ? (await refetch()).data?.expenses ?? expenses : expenses
    if (request !== latestRequest.current) return
    setOpening(false)
    const found = rows.find((e) => e.id === expense.id)
    if (!found || moneyLocked) return
    setEditingExpense(found)
    setEditorKey((k) => k + 1)
    setEditorOpen(true)
  }

  // ?editExpense=<id> (from "Edit items" on Who had what) opens that expense in the editor once the list has loaded.
  const editRequest = searchParams.get('editExpense')
  useEffect(() => {
    if (!editRequest || !data) return
    void openEdit({ id: editRequest })
    const next = new URLSearchParams(searchParams)
    next.delete('editExpense')
    setSearchParams(next, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editRequest, data])

  const [recordOpen, setRecordOpen] = useState(false)

  const openAdd = () => {
    latestRequest.current++ // an edit still being fetched must not open over the new expense
    setOpening(false)
    setEditingExpense(null)
    setEditorKey((k) => k + 1)
    setEditorOpen(true)
  }

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton variant="card" height={140} />
        <Skeleton variant="list" lines={4} />
      </div>
    )
  }

  if (isError) {
    return <ExpenseFetchErrorState label="expenses" onRetry={() => refetch()} />
  }

  return (
    <div className="space-y-4">
      {/* Back from a banking app after a reload: ask here too, not only inside Settle up. */}
      {!settleUpOpen && !archived && <PayReturnPrompt tripId={trip.id} userId={user?.id} />}

      <MoneyPositionHeader
        expenses={expenses}
        settlements={settlements}
        carryovers={carryovers}
        participants={participants}
        allParticipants={allParticipants}
        currentUserId={user?.id}
        baseCurrency={trip.base_currency}
        frozen={trip.settlement_snapshot != null}
        inputsSettled={inputsSettled}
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

      {/* Settle-up STATE card (plan §4 #4): only prominent when there's an
          active flow to finish, otherwise the position header's "Settle"
          button above is the only entry point (no redundant chrome). */}
      {settleUpIsProminent && !archived && (
        <button
          type="button"
          onClick={() => setSettleUpOpen(true)}
          className="w-full text-left rounded-[var(--radius-lg)] border border-[var(--border-accent-soft)] bg-[var(--surface-accent-soft)] dark:bg-accent-950/30 p-4 press-scale hover:border-accent-400 transition-colors"
        >
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-accent-800 dark:text-accent-300">
                {isFrozen ? '🔒 Balances are frozen — settling up is under way' : '🏁 Trip complete — settle up'}
              </p>
              <p className="text-xs text-accent-700 dark:text-accent-400 mt-0.5">
                {isFrozen ? 'Review suggested payments and mark them paid.' : 'Wrap up who owes what before everyone forgets.'}
              </p>
            </div>
            <span className="text-accent-600 dark:text-accent-400 shrink-0" aria-hidden="true">
              →
            </span>
          </div>
        </button>
      )}

      <MoneyFilterChips filters={filters} onChange={setFilters} currentUserId={user?.id} />

      {opening && (
        <p role="status" className="fixed inset-x-0 bottom-24 z-toast mx-auto w-fit rounded-[var(--radius-full)] border border-[var(--border-subtle)] bg-[var(--surface-sunken)] px-4 py-2 text-sm text-[var(--text-secondary)] shadow-lg">
          Opening the expense…
        </p>
      )}

      <ExpenseFeed
        grouped={grouped}
        participantsByUserId={participantsByUserId}
        baseCurrency={trip.base_currency}
        currentUserId={user?.id}
        tripId={trip.id}
        tripStartDate={trip.start_date}
        tripEndDate={trip.end_date}
        onEdit={(e) => void openEdit(e)}
        onOpenClaim={(code) => navigate(`/claim/${code}`)}
        editDisabled={!!moneyLocked}
        onAddExpense={moneyLocked ? undefined : openAdd}
        canManage={canManageTrip}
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

      {/* My spending — pushed from the position header's "see my breakdown" (plan §4 #5), not a tab. */}
      <Modal isOpen={mySpendingOpen} onClose={() => setMySpendingOpen(false)} size="xl" title="What you paid and owe">
        <MySpendingTab trip={trip} />
      </Modal>
    </div>
  )
}
