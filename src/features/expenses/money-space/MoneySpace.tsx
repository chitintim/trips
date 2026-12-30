import { useEffect, useMemo, useRef, useState } from 'react'
import { onlineManager } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Button, Card, Input, Modal, Section, Skeleton } from '../../../components/ui'
import { useSavedCopyAt } from '../../../lib/offline/savedCopy'
import { EXPENSE_PARAM } from '../../../lib/share/tripLinks'
import { PaymentToConfirmCard } from './PaymentToConfirmCard'
import { LookAlikeCard } from '../settle-up/view/LookAlikeCard'
import { lookAlikeCards, receiverWords } from '../settle-up/confirmPayments'
import { firstNames } from '../settle-up/firstNames'
import { frozenReader as readerOf } from '../settle-up/frozenReader'
import { loadView } from '../../../lib/queries/loadView'
import { QuickCaptureSheet } from '../quick-capture/QuickCaptureSheet'
import { KeptExpensesRow } from '../quick-capture/KeptExpensesRow'
import { useHoldFocus } from '../lib/focus'
import { settleUnavailable } from '../../../lib/money/settleSupport'
import { ADD_EXPENSE_LABEL } from '../quick-capture/addExpenseEntry'
import { ExpenseDetailSheet } from '../expenses-tab/ExpenseDetailSheet'
import { disputeSupported, isDisputed } from '../settle-up/paymentDispute'
import { computeRemainingSuggestions, mismatchesNow } from '../settle-up/settleUpLogic'
import { buildSettleUpPeople } from '../settle-up/settleUpPeople'
import { useAuth } from '../../../hooks/useAuth'
import { useTripPermissions } from '../../../hooks/useTripPermissions'
import { useExpenses } from '../../../lib/queries/useExpenses'
import { useCarriedBalances } from '../../../lib/queries/useCarriedBalances'
import { useMoneyRead } from '../../../lib/queries/useHeld'
import { MoneyUnread } from '../components/MoneyUnread'
import { useParticipants, useAllParticipants } from '../../../lib/queries/useTrip'
import { mayRecordByHand } from '../settle-up/paymentPowers'
import { effectiveTripStage } from '../../../lib/tripStage'
import { MoneyPositionHeader } from './MoneyPositionHeader'
import { useMoneyInputsSettled } from './useMoneyInputsSettled'
import { MoneyFilterChips } from './MoneyFilterChips'
import { ExpenseFeed } from '../expenses-tab/ExpenseFeed'
import { LazyExpenseEditor } from '../editor/LazyExpenseEditor'
import { SettleUpTab } from '../settle-up/SettleUpTab'
import { PayReturnPrompt } from '../settle-up/pay/PayReturnPrompt'
import { usePendingPayment } from '../settle-up/pay/pendingPayment'
import { tripWriteState } from '../../trip-lifecycle/lib/tripWritable'
import { RecordPaymentSheet } from '../settle-up/RecordPaymentSheet'
import { useSavingPayment } from '../../../lib/queries/moneySaving'
import { toMinorUnits } from '../../../lib/money/minorUnits'
import { MySpendingTab } from '../my-spending/MySpendingTab'
import { EMPTY_FILTERS, applyExpenseFilters, searchExpenses } from '../expenses-tab/ExpenseFilters'
import { applySettlementFilters, groupMoneyFeedByDay, isFeedSettlement } from '../lib/settlementFeed'
import { ExpenseFetchErrorState } from '../components/ExpenseFetchErrorState'
import type { Trip } from '../../../types'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'

/** From this many expenses the list has "Find an expense" above it. */
const SEARCH_FROM = 8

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
  const expensesQuery = useExpenses(trip.id)
  const { data, refetch } = expensesQuery
  const { data: participants = [] } = useParticipants(trip.id)
  const { data: allParticipants = [] } = useAllParticipants(trip.id)
  const carried = useCarriedBalances(trip.id)
  const { carryovers } = carried
  // Everything a figure or a pay button is made of. The list of expenses needs only the expenses.
  const figures = useMoneyRead(trip.id)
  const inputsSettled = useMoneyInputsSettled(trip.id)
  const pendingPayment = usePendingPayment(trip.id, user?.id)

  const [filters, setFilters] = useState(EMPTY_FILTERS)
  const [editorOpen, setEditorOpen] = useState(false)
  const [adding, setAdding] = useState(false)
  const [addKey, setAddKey] = useState(0)
  /** The expense open to read, by id, so what is drawn is what the list holds now. */
  const [reading, setReading] = useState<{ id: string; key: number } | null>(null)
  const [checking, setChecking] = useState(false)
  const [search, setSearch] = useState('')
  const savedAt = useSavedCopyAt()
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
  // People who have left are still named on what they paid.
  const participantsByUserId = useMemo(() => Object.fromEntries([...allParticipants, ...participants].map((p) => [p.user_id, p])), [allParticipants, participants])
  const searching = expenses.length >= SEARCH_FROM ? search.trim() : ''
  const filtered = useMemo(
    () => searchExpenses(applyExpenseFilters(expenses, filters), searching, (id) => participantsByUserId[id]?.user.full_name ?? ''),
    [expenses, filters, searching, participantsByUserId]
  )
  // Settlements interleave into the feed as first-class P2P transactions
  // ('suggested' proposals excluded; 'marked_paid' shown as pending), so
  // mid-trip payments are visible where they happened, not only in Settle up.
  const filteredSettlements = useMemo(
    // Searching is for an expense, so payments stand aside.
    () => (searching ? [] : applySettlementFilters(settlements.filter(isFeedSettlement), filters, trip.base_currency)),
    [settlements, filters, searching, trip.base_currency]
  )
  const grouped = useMemo(() => groupMoneyFeedByDay(filtered, filteredSettlements), [filtered, filteredSettlements])
  // Somebody says they paid you (and you have not said it hasn't arrived): that comes first.
  const toConfirm = settlements.filter((s) => s.status === 'marked_paid' && s.to_user_id === user?.id && !isDisputed(s))
  const shortNames = firstNames(allParticipants, participants)
  const nameOf = (id: string) => shortNames[id] ?? 'Someone'
  // Payments that look the same are one card with one question, not a "Confirm received" each (143 item 4).
  const lookAlikes = lookAlikeCards(settlements, trip.base_currency, user?.id)
  const grouped_ids = new Set(lookAlikes.flatMap((g) => g.rows.map((r) => r.id)))
  const alone = toConfirm.filter((s) => !grouped_ids.has(s.id))

  // What Settle up would suggest now, to say when a payment waiting here no longer matches it (the same sum as on Settle up).
  const mismatches = useMemo(() => {
    if (toConfirm.length === 0 || !inputsSettled || !carried.known) return new Map<string, number>()
    const people = buildSettleUpPeople({ expenses, settlements, carryovers, baseCurrency: trip.base_currency, active: participants, all: allParticipants })
    return mismatchesNow({ expenses, settlements, people, baseCurrency: trip.base_currency, carryovers, snapshot: trip.settlement_snapshot })
  }, [toConfirm.length, inputsSettled, carried.known, expenses, settlements, carryovers, trip.base_currency, participants, allParticipants, trip.settlement_snapshot])

  // "Did you pay?" says when what is suggested has changed since the pay button was tapped, as on Settle up (not once frozen).
  const suggestedNowMinor = isFrozen
    ? undefined
    : (toUserId: string) => {
        const people = buildSettleUpPeople({ expenses, settlements, carryovers, baseCurrency: trip.base_currency, active: participants, all: allParticipants })
        return computeRemainingSuggestions(expenses, settlements, people, trip.base_currency, true, carryovers)
          .filter((t) => t.from === user?.id && t.to === toUserId)
          .reduce((sum, t) => sum + toMinorUnits(t.amount, trip.base_currency), 0)
      }

  // An expense is edited against the version the editor opens on, so it never opens on the cached list: the person's own claim, answer or leftover
  // share (here, on Who had what, or from an email link) may have moved it since, and their first save would then be refused as somebody else's change.
  // Offline, or if the read fails, the copy on screen is used: the database still refuses a stale save.
  const [opening, setOpening] = useState(false)
  const latestRequest = useRef(0)
  const openExpense = async (expense: { id: string }) => {
    const request = ++latestRequest.current
    if (moneyLocked) return read(expense.id)
    setOpening(true)
    const rows = onlineManager.isOnline() ? (await refetch()).data?.expenses ?? expenses : expenses
    if (request !== latestRequest.current) return
    setOpening(false)
    const found = rows.find((e) => e.id === expense.id)
    // Deleted by somebody else: the read view (if it is open) says so, and nothing opens on the old copy.
    if (!found) return
    setReading(null)
    setEditingExpense(found)
    setEditorKey((k) => k + 1)
    setEditorOpen(true)
  }

  const readCount = useRef(0)
  const read = (id: string) => setReading({ id, key: ++readCount.current })

  // ?expense=<id> (a link in a message) opens that expense to read, once, and leaves the address. One that is not in the list is
  // looked for again first: the list on screen may be older than the link.
  const linked = searchParams.get(EXPENSE_PARAM)
  useEffect(() => {
    if (!linked || !data) return
    const next = new URLSearchParams(searchParams)
    next.delete(EXPENSE_PARAM)
    setSearchParams(next, { replace: true })
    read(linked)
    if (data.expenses.some((e) => e.id === linked) || savedAt !== null || !onlineManager.isOnline()) return
    setChecking(true)
    void refetch().finally(() => setChecking(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linked, data])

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
  const savingPayment = useSavingPayment(trip.id)
  const holdFocus = useHoldFocus()

  // "Did you pay?" holds the filled button unless a payment is waiting for you to confirm.
  const asking = !archived && !!pendingPayment && toConfirm.length === 0

  const openAdd = () => {
    latestRequest.current++ // an edit still being fetched must not open over the new expense
    setOpening(false)
    setAddKey((k) => k + 1)
    setAdding(true)
  }

  // Balances brought over from another trip move the figures: drawn without them they are wrong, and "Settle up" can vanish under a finger.
  const loaded = loadView(expensesQuery)
  if (loaded === 'loading' || (loaded === 'ready' && !figures.known && figures.pending)) {
    return (
      <div className="space-y-6">
        <Skeleton variant="card" height={220} />
        <Card>
          <Skeleton variant="list" lines={4} />
        </Card>
      </div>
    )
  }

  if (loaded === 'failed') {
    return <ExpenseFetchErrorState label="expenses" onRetry={() => { void refetch(); if (!figures.known) figures.retry() }} />
  }

  // Each payment waiting for "Confirm received": confirming is safe with or without the figures; what it would mean is said only with them.
  const toConfirmCards =
      user && toConfirm.length > 0
        ? [
            ...lookAlikes.map((g, i) => (
              <div key={g.key} className="inset-line px-[16px] py-2">
                <LookAlikeCard
                  tripId={trip.id}
                  group={g}
                  payerName={nameOf(g.from)}
                  receiverName={nameOf(g.to)}
                  primary={i === 0}
                  canDispute={disputeSupported(settlements)}
                  onSomeOfThem={() => setSettleUpOpen(true)}
                />
              </div>
            )),
            ...alone.map((s, i) => (
              <div key={s.id} className="inset-line px-[16px] py-2">
                <PaymentToConfirmCard
                  tripId={trip.id}
                  settlement={s}
                  payerName={nameOf(s.from_user_id)}
                  receiverName={nameOf(s.to_user_id)}
                  baseCurrency={trip.base_currency}
                  primary={i === 0 && lookAlikes.length === 0}
                  canDispute={disputeSupported(settlements)}
                  words={
                    inputsSettled && figures.known
                      ? receiverWords({
                          expenses,
                          settlements,
                          carryovers,
                          participantIds: participants.map((p) => p.user_id),
                          baseCurrency: trip.base_currency,
                          frozen: isFrozen,
                          me: user.id,
                          payment: s,
                          sender: nameOf(s.from_user_id),
                          expectedNothing: mismatches.get(s.id) === 0,
                          canDispute: disputeSupported(settlements),
                        })
                      : null
                  }
                />
              </div>
            )),
          ]
        : null

  return (
    <div ref={holdFocus} className="space-y-4">
      {/* Back from a banking app after a reload: ask here too, not only inside Settle up. */}
      {!settleUpOpen && !archived && <PayReturnPrompt tripId={trip.id} userId={user?.id} primary={asking} suggestedNowMinor={inputsSettled ? suggestedNowMinor : undefined} />}

      <KeptExpensesRow trip={trip} />

      {figures.known ? (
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
          frozenReader={readerOf({
            frozenBy: trip.settlement_snapshot_by,
            viewerId: user?.id,
            canManage: canManageTrip,
            organiserIds: participants.filter((p) => p.role === 'organizer').map((p) => p.user_id),
            nameOf: (id) => shortNames[id],
          })}
          confirm={toConfirmCards}
          tripOver={!archived && effectiveTripStage(trip) === 'trip_completed'}
          saving={savingPayment}
          onRecordPayment={settleUnavailable(trip.base_currency) || !mayRecordByHand(user?.id, participants, { moneyLocked: !!moneyLocked }) ? null : () => setRecordOpen(true)}
          onSettleUp={() => {
            setFocusDuplicates(false)
            setSettleUpOpen(true)
          }}
          onSeeDuplicates={() => {
            setFocusDuplicates(true)
            setSettleUpOpen(true)
          }}
          onSeeMyBreakdown={() => setMySpendingOpen(true)}
          onOpenExpense={read}
        />
      ) : (
        <Card noPadding>
          {toConfirmCards}
          <MoneyUnread carriedFailed={figures.carriedFailed} onRetry={figures.retry} />
        </Card>
      )}

      {opening && (
        <p role="status" className="fixed inset-x-0 bottom-24 z-30 mx-auto w-fit rounded-badge bg-[var(--surface-sheet)] px-4 py-2 text-meta text-[var(--text-secondary)] shadow-float">
          Opening the expense…
        </p>
      )}

      {/* 8px between "Add expense" and what is under it, taken from the gap above so the list starts no lower. */}
      <Section
        className="-mt-2"
        title="Expenses"
        action={
          !moneyLocked && expenses.length + settlements.length > 0 ? (
            <Button variant="secondary" size="sm" onClick={openAdd}>
              {ADD_EXPENSE_LABEL}
            </Button>
          ) : undefined
        }
      >
        <div className="space-y-3 pt-2">
          {expenses.length >= SEARCH_FROM && (
            <Input id="find-expense" type="search" aria-label="Find an expense" placeholder="Find an expense" value={search} onChange={(e) => setSearch(e.target.value)} />
          )}
          {expenses.length + settlements.length > 0 && <MoneyFilterChips filters={filters} onChange={setFilters} currentUserId={user?.id} />}
          {grouped.length === 0 && expenses.length + settlements.filter(isFeedSettlement).length > 0 ? (
            <p className="py-4 text-center text-body text-[var(--text-muted)]">{searching ? 'No expense matches that.' : 'Nothing matches that filter.'}</p>
          ) : (
            <ExpenseFeed
              key={JSON.stringify([filters, searching])}
              grouped={grouped}
              participantsByUserId={participantsByUserId}
              baseCurrency={trip.base_currency}
              currentUserId={user?.id}
              tripStartDate={trip.start_date}
              tripEndDate={trip.end_date}
              onOpen={(e) => read(e.id)}
              onOpenClaim={(code) => navigate(`/claim/${code}`)} // copy-ok: a route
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

      <LazyExpenseEditor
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

      {/* One expense to read: after the other sheets, so it opens over "How this adds up". */}
      {reading && (
        <ExpenseDetailSheet
          key={reading.key}
          expense={expenses.find((e) => e.id === reading.id)}
          checking={checking}
          trip={trip}
          participantsByUserId={participantsByUserId}
          currentUserId={user?.id}
          onClose={() => {
            latestRequest.current++ // an edit still being fetched must not open after it was closed
            setOpening(false)
            setReading(null)
          }}
          onEdit={moneyLocked ? undefined : () => openExpense({ id: reading.id })}
          onOpenClaim={(code) => navigate(`/claim/${code}`)} // copy-ok: a route
        />
      )}

      {/* What you paid and owe: from "By category and day", over the sum. */}
      <Modal isOpen={mySpendingOpen} onClose={() => setMySpendingOpen(false)} size="xl" title="What you paid and owe">
        <MySpendingTab trip={trip} />
      </Modal>
    </div>
  )
}
