import { tripWriteState, ARCHIVED_BANNER } from '../../trip-lifecycle/lib/tripWritable'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Banner, Card, Button, Chip, Icon, Skeleton, EmptyState, Modal, SegmentedControl, TickCircle, ConfirmDiscardSheet, useToast } from '../../../components/ui'
import { useAuth } from '../../../hooks/useAuth'
import { useTripPermissions } from '../../../hooks/useTripPermissions'
import { useSetMyReceiptClaims, useSetReceiptClaims, useShareLeftovers } from '../../../lib/queries/useExpenses'
import { useClaimResponses } from '../../../lib/queries/useClaimResponses'
import { useParticipants, useTrip } from '../../../lib/queries/useTrip'
import { clearDraft, loadDraft, saveDraft, useUnsavedChangesGuard } from '../../../lib/forms'
import { useDocumentTitle } from '../../../hooks/useDocumentTitle'
import { OfflineBanner } from '../../../components/layout/OfflineBanner'
import { DISABLED_LOOK } from '../../../components/ui/blocked'
import { MetaText } from '../../../components/ui/MetaText'
import { loadView } from '../../../lib/queries/loadView'
import { tripZone } from '../../../lib/time'
import { formatDate } from '../../../lib/time'
import { toMinorUnits } from '../../../lib/money'
import { formatMoney, formatMoneyMinor } from '../lib/formatMoney'
import { claimLeftoverAmount, claimOwnAmount, claimOwnQuantity, hasOwnClaim } from '../lib/balances'
import { useClaimLink, useClaimRealtime } from './useClaimData'
import { summarizeLineClaims, summarizeOverallProgress, maxClaimableQuantity, claimAmount, isStepperClaim, shareLineMinor, unclaimedMinor, hasDirectUnitClaims, sharePickProblem, lockedSharePeople, lineIsEqualSplit, selfTogglePick, REPLACES_OWN_ENTRIES_WARNING } from './claimMath'
import { describeClaimError, describeOwnClaimError } from './claimErrors'
import { leftoverFollowUp, everythingSharedOut } from './leftoverReshare'
import type { ClaimRow, LineRow } from './claimMath'
import { describeMyShare, formatClaimQuantity } from './claimFractions'
import { labelOfUser, peopleOnReceipt } from './claimPeople'
import { claimedByLine, keptPicks, OverTaken } from './claimKept'
import { moneySpaceUrl, staysWithLine } from './claimDone'
import { ClaimMatrix } from './ClaimMatrix'
import { WhoHadWhat } from './WhoHadWhat'
import { ClaimFoot } from './ClaimFoot'
import { useStayPut } from '../../../components/ui/useStayPut'
import { resyncSelections } from './claimSelections'
import { LeftoversSheet } from './LeftoversSheet'
import { ShareClaimLink } from './ShareClaimLink'
import { ClaimReplyBar } from './ClaimReplyBar'
import { receiptTableSupport } from './receiptTable'
import { ReceiptLightbox } from '../components/ReceiptLightbox'

type View = 'mine' | 'who' | 'overview'

/**
 * The receipt's claim screen (/claim/:code). Everyone on the trip can tap the
 * items they had (whole units with the steppers) and see what the payer put
 * them down for. The payer and people who manage the trip also get "Who had
 * what" (record it for everyone, e.g. at the table), a read-only overview, the
 * leftovers sheet and a share link. It never locks because the receipt is
 * fully claimed: a person can always fix their own claim (which re-opens the
 * leftovers); it only locks while balances are frozen.
 */
// one-primary: "Try again" is the failed screen and "Save" is its own sheet; at the page's foot it is "Save my items" or "That's everything", never both
export function ClaimPage() {
  const { code } = useParams<{ code: string }>()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { user } = useAuth()
  const link = useClaimLink(code)
  const { data: resolution, error, refetch } = link
  const { data: participants = [] } = useParticipants(resolution?.tripId)
  // ClaimPage is a standalone route (/claim/:code), not a child of MoneySpace,
  // so it fetches the trip's freeze state directly -- same isFrozen source
  // (trip.settlement_snapshot) MoneySpace/SettleUpTab already use.
  const { data: trip } = useTrip(resolution?.tripId)
  const { canManageTrip } = useTripPermissions(trip)
  const isFrozen = !!trip?.settlement_snapshot
  const archived = !!tripWriteState(trip).readOnly
  const responses = useClaimResponses(resolution?.tripId)
  const saveClaims = useSetMyReceiptClaims()
  const setClaims = useSetReceiptClaims()
  const shareLeftovers = useShareLeftovers()
  const { showToast } = useToast()

  const currentUserName = participants.find((p) => p.user_id === user?.id)?.user.full_name || user?.email || 'Someone'
  const { broadcastSelection } = useClaimRealtime(resolution?.expense.id, user?.id, currentUserName)

  const [localSelections, setLocalSelections] = useState<Record<string, number>>({})
  const [initialized, setInitialized] = useState(false)
  const [view, setView] = useState<View>(searchParams.get('assign') === '1' ? 'who' : 'mine')
  const [showReceiptLightbox, setShowReceiptLightbox] = useState(false)
  /** The reply as it stood when the viewer last answered or took it back, until the focus has been seen to. */
  const answeredFrom = useRef<{ was: string | null } | null>(null)
  // A line's buttons are swapped for others as picks change: the focus stays on the line.
  const stayPut = useStayPut()
  const stayInFoot = useStayPut()
  const [showLeftovers, setShowLeftovers] = useState(false)
  const [shareLineId, setShareLineId] = useState<string | null>(null)
  const [sharePick, setSharePick] = useState<string[]>([])
  // Picks kept on this phone and brought back: whether to say so, and whether any item has gone since.
  const [kept, setKept] = useState<{ restored: boolean; dropped: boolean }>({ restored: false, dropped: false })
  const [showOriginal, setShowOriginal] = useState(false)
  const [footerSlot, setFooterSlot] = useState<HTMLDivElement | null>(null)
  const draftKey = resolution ? `receipt:${resolution.expense.id}` : null

  /** My whole-unit claims per line (what the steppers edit; the own part of the row). Shared, leftover-only and legacy-fraction rows are not in here. */
  const stepperSelections = (claims: ClaimRow[]): Record<string, number> => {
    const mine: Record<string, number> = {}
    for (const claim of claims) {
      if (claim.user_id === user?.id && isStepperClaim(claim)) mine[claim.line_item_id] = (mine[claim.line_item_id] ?? 0) + claimOwnQuantity(claim)
    }
    return mine
  }

  useEffect(() => {
    if (!resolution || !user || initialized) return
    const onServer = stepperSelections(resolution.claims)
    const draft = loadDraft<{ picks: Record<string, number> }>(`receipt:${resolution.expense.id}`, undefined, undefined, user.id)
    const back = keptPicks(draft?.picks, resolution.lineItems.map((l) => l.id), onServer)
    setLocalSelections({ ...onServer, ...back.picks })
    setKept({ restored: Object.keys(back.picks).length > 0, dropped: back.dropped })
    // The kept picks are changes against what the server has now, not against an empty receipt.
    prevSavedRef.current = savedSelections
    setInitialized(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolution, user, initialized])

  const claimsByLine = useMemo(() => {
    const map = new Map<string, ClaimRow[]>()
    if (!resolution) return map
    for (const claim of resolution.claims) {
      const list = map.get(claim.line_item_id) || []
      list.push(claim)
      map.set(claim.line_item_id, list)
    }
    return map
  }, [resolution])

  // localSelections diverging from the caller's last SAVED claims is exactly
  // the "unsaved changes" state -- compare the two rather than tracking a
  // separate dirty flag, so it's right whether the divergence came from a tap
  // here or a realtime update elsewhere.
  const savedSelections = useMemo(() => (resolution && user ? stepperSelections(resolution.claims) : {}), 
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [resolution, user])

  // Follow claims that change elsewhere (Who had what, a re-itemise, another phone), keeping this person's own unsaved taps.
  const prevSavedRef = useRef(savedSelections)
  useEffect(() => {
    const prev = prevSavedRef.current
    prevSavedRef.current = savedSelections
    if (prev === savedSelections) return
    setLocalSelections((cur) => resyncSelections(cur, prev, savedSelections))
  }, [savedSelections])

  // Balances froze (here, or found out after a refused save): nothing can be saved any more, so the taps go back to what the server holds.
  // Otherwise the page would look unsaved forever and keep asking before it lets you leave.
  useEffect(() => {
    if (isFrozen) setLocalSelections(savedSelections)
  }, [isFrozen, savedSelections])

  const changedLineIds = useMemo(() => {
    const keys = new Set([...Object.keys(localSelections), ...Object.keys(savedSelections)])
    return [...keys].filter((key) => (localSelections[key] ?? 0) !== (savedSelections[key] ?? 0))
  }, [localSelections, savedSelections])
  const isDirty = changedLineIds.length > 0

  const { confirmClose, guardProps } = useUnsavedChangesGuard(isDirty)

  // Every unsaved pick is kept on this phone at once (a call or a locked screen may end the page), and forgotten once it is saved.
  const userId = user?.id
  useEffect(() => {
    if (!initialized || !draftKey || !userId) return
    if (changedLineIds.length === 0) return clearDraft(draftKey, userId)
    saveDraft(draftKey, { picks: Object.fromEntries(changedLineIds.map((id) => [id, localSelections[id] ?? 0])) }, Date.now(), userId)
  }, [initialized, draftKey, userId, changedLineIds, localSelections])

  useDocumentTitle(resolution && trip ? `${resolution.expense.vendor_name || resolution.expense.description} – ${trip.name}` : null)

  // An answer replaces the button that gave it, or takes the whole card away ("I wasn't there"): the focus goes to what now stands for it,
  // Undo where there is one, else the receipt's name.
  const replyNow = responses.rows.find((r) => r.expense_id === resolution?.expense.id && r.user_id === userId)?.response ?? null
  useEffect(() => {
    const from = answeredFrom.current
    if (!from || replyNow === from.was) return
    answeredFrom.current = null
    const active = document.activeElement
    // Somebody who has moved on keeps their place.
    if (active && active !== document.body && !active.closest('[data-pinned-foot], [data-reply]')) return
    const to = document.querySelector<HTMLElement>('[data-reply] [data-focus-next]') ?? document.querySelector<HTMLElement>('[data-pinned-foot] button') ?? document.querySelector<HTMLElement>('h1')
    if (!to) return
    if (!to.matches('button') && !to.hasAttribute('tabindex')) to.setAttribute('tabindex', '-1')
    to.focus({ preventScroll: true })
    if (to.matches(':focus-visible')) to.scrollIntoView?.({ block: 'nearest' })
  })

  // An error only when there is nothing to show (ruling 143, item 10); a link the server says is gone is an answer, not a failed refresh.
  const loaded = loadView(link)
  const gone = (error as { code?: string } | null)?.code === 'PGRST116'
  if (loaded === 'loading') {
    return (
      <div className="min-h-screen bg-[var(--surface-page)]">
        <div className="mx-auto max-w-lg px-4 py-6">
          <Skeleton variant="list" lines={6} />
        </div>
      </div>
    )
  }

  if (loaded === 'failed' || gone || !resolution) {
    // A Postgres/PostgREST "no rows" (PGRST116, from the .single() lookup by
    // code) is genuinely a bad/expired link; anything else is a generic fetch
    // failure and gets a retry instead.
    const isNotFound = gone || (!error && loaded === 'ready')
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--surface-page)] p-4">
        <Card className="max-w-md">
          {isNotFound ? (
            <EmptyState icon={<Icon name="link" />} title="Link not found" description="This link may have run out, or be missing a piece." />
          ) : (
            <EmptyState
              icon={<Icon name="error" />}
              title="Couldn't open this receipt"
              description="Couldn't do that. Check your connection and try again."
              action={
                <Button variant="primary" onClick={() => refetch()}>
                  Try again
                </Button>
              }
            />
          )}
        </Card>
      </div>
    )
  }

  const { expense, lineItems, claims } = resolution
  const currency = expense.currency
  const isPayer = user?.id === expense.paid_by
  // An archived trip offers nobody anything to change: no Who had what, no leftovers, no link to share.
  const canRecord = !archived && (isPayer || canManageTrip)
  const canWho = canRecord
  const canLeftovers = canRecord
  // The one shared "who is on this receipt" rule (RSVP switch and "I wasn't there" replies included).
  const people = peopleOnReceipt(expense, participants, claims, {
    confirmationEnabled: trip?.confirmation_enabled === true,
    responses: responses.rows.filter((r) => r.expense_id === expense.id),
    lineItems,
  })
  const isTagged = !!user && people.some((p) => p.id === user.id)
  // Payer and managers have full power (they pick anyone). A tagged person can only toggle THEMSELVES on an item
  // ("I had some of this too" / "Not mine"), within the server's rules (sharePickProblem).
  const canSharePick = !archived && (canRecord || isTagged)
  const activeView: View = view === 'who' && !canWho ? 'mine' : view === 'overview' && !canRecord ? 'mine' : view
  const overallProgress = summarizeOverallProgress(lineItems, claims)
  const unclaimed = unclaimedMinor(lineItems, claims, currency)
  const payerName = isPayer ? 'You' : labelOfUser(expense.paid_by, people, participants)
  // Receipts phase 2: reply buttons and the deadline line.
  const tableSupport = receiptTableSupport({ expense, responsesAvailable: responses.available })
  // Frozen balances lock the page. So does a CLOSED receipt (leftovers shared): its claims are final for everyone, the payer included, until
  // the payer reopens it. A fully claimed receipt otherwise stays open so a person can still fix their own claim.
  const isClosed = tableSupport.phase === 'closed'
  const isReadOnly = archived || isFrozen || isClosed
  const myResponse = (responses.rows.find((r) => r.expense_id === expense.id && r.user_id === user?.id)?.response ?? null) as 'done' | 'not_there' | null
  const showReplyBar = !archived && !!tableSupport.columns && (tableSupport.phase === 'open' || tableSupport.phase === 'closed') && (isTagged || isPayer)

  const otherRowsOnLine = (lineId: string) => (claimsByLine.get(lineId) ?? []).filter((c) => !(c.user_id === user?.id && isStepperClaim(c)))
  const myAmount = (li: LineRow, qty: number) => claimAmount(li, qty, otherRowsOnLine(li.id), currency)

  const updateQuantity = (lineItemId: string, quantity: number) => {
    const next = { ...localSelections, [lineItemId]: quantity }
    setLocalSelections(next)

    const payload: Record<string, { lineItemId: string; quantity: number; amount: number }> = {}
    for (const [id, qty] of Object.entries(next)) {
      const li = lineItems.find((l) => l.id === id)
      if (li && qty > 0) payload[id] = { lineItemId: id, quantity: qty, amount: myAmount(li, qty) }
    }
    broadcastSelection(payload)
  }

  const afterOwnChange = async () => {
    // The leftover share inside my row on a line I edit goes with the row; if leftovers had been shared on the receipt (any line), they
    // need sharing again (payer / managers only). For anyone else the removed value returns to "unclaimed" for the payer, who is told.
    const followUp = leftoverFollowUp({ expense, claims, canShare: canLeftovers })
    if (followUp === 'none') return
    if (followUp === 'reshare') {
      try {
        await shareLeftovers.mutateAsync({ expenseId: expense.id, mode: 'same', currency })
      } catch {
        showToast({ type: 'info', message: 'The shared leftovers need sharing again' })
      }
    } else {
      showToast({ type: 'info', message: `Leftovers were already shared on this receipt`, description: `${payerName === 'You' ? 'You' : payerName} may need to share them again after your change.` })
    }
  }

  const handleSave = async (): Promise<boolean> => {
    if (!user) return false
    const toSave = changedLineIds
      .filter((id) => (localSelections[id] ?? 0) > 0)
      .map((lineItemId) => {
        // quantities only: the database works out what each unit costs
        return { line_item_id: lineItemId, quantity_claimed: localSelections[lineItemId] }
      })
    try {
      // Only the lines that changed are replaced, so shared and leftover rows
      // on other lines are never touched.
      await saveClaims.mutateAsync({ expenseId: expense.id, claims: toSave, lineItemIds: changedLineIds })
      if (draftKey) clearDraft(draftKey, user.id)
      setKept({ restored: false, dropped: false })
      showToast({ type: 'success', message: 'Saved' })
      // set_my_receipt_claims already rebuilds the leftovers on the server
      return true
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't save your picks", description: describeOwnClaimError(err) })
      return false
    }
  }

  /**
   * "Not mine" on a shared item. Everyone, the payer and managers included, goes through the shared-line function (a shared or fractional
   * share is not a whole-unit claim, so the own-claims function refuses it). Where taking me off would also re-split other people's amounts
   * (an item shared by everyone, or others holding unequal parts) the payer / manager gets the share picker instead of a silent re-split.
   */
  const takeMeOff = (li: LineRow) => {
    const rows = claimsByLine.get(li.id) ?? []
    const others = [...new Set(rows.filter(hasOwnClaim).map((c) => c.user_id))].filter((id) => id !== user?.id)
    if (canRecord && (li.shared_by_all || (others.length > 0 && !lineIsEqualSplit(li, rows, currency)))) {
      openSharePicker(li)
      return
    }
    void toggleSelf(li, false)
  }

  /** An ordinary tagged person: put myself on a line someone else holds, or take myself off it. One call, nobody else is touched. */
  const toggleSelf = async (li: LineRow, on: boolean) => {
    if (!user) return
    const rows = claimsByLine.get(li.id) ?? []
    const existing = [...new Set(rows.filter(hasOwnClaim).map((c) => c.user_id))]
    const pick = selfTogglePick(existing, user.id, on)
    // The payer and managers may take themselves off anything (takeMeOff sends the cases that would re-split others to the picker).
    const problem = canRecord ? null : sharePickProblem({
      fullPower: false,
      me: user.id,
      pick,
      existing,
      lineSharedByAll: !!li.shared_by_all,
      othersSplitUnequal: !lineIsEqualSplit(li, rows, currency),
    })
    if (problem) {
      showToast({ type: 'info', message: problem })
      return
    }
    try {
      await setClaims.mutateAsync({ expenseId: expense.id, claims: [{ line_item_id: li.id, user_ids: pick }] })
      setLocalSelections((prev) => {
        const next = { ...prev }
        delete next[li.id]
        return next
      })
      showToast({ type: 'success', message: on ? 'Added to your items' : 'Taken off your items' })
      void afterOwnChange()
    } catch (err) {
      showToast({ type: 'error', message: on ? "Couldn't add it" : "Couldn't take it off", description: describeClaimError(err, undefined, canRecord ? undefined : payerName) })
    }
  }

  const openSharePicker = (li: LineRow) => {
    const current = (claimsByLine.get(li.id) ?? []).filter(hasOwnClaim).map((c) => c.user_id)
    // "I shared this" starts with me and everyone already on the item switched on.
    setSharePick([...new Set([...(user ? [user.id] : []), ...current])])
    setShareLineId(li.id)
  }

  const confirmShare = async () => {
    if (!shareLineId) return
    try {
      await setClaims.mutateAsync({ expenseId: expense.id, claims: [{ line_item_id: shareLineId, user_ids: sharePick }] })
      setLocalSelections((prev) => {
        const next = { ...prev }
        delete next[shareLineId]
        return next
      })
      showToast({ type: 'success', message: sharePick.length > 1 ? `Shared between ${sharePick.length}` : 'Saved' })
      setShareLineId(null)
      void afterOwnChange()
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't save how it was shared", description: describeClaimError(err, undefined, canRecord ? undefined : payerName) })
    }
  }

  const myTotalMinor = lineItems.reduce((sum, li) => {
    // Fixed shares count in full; a stepper row counts only its leftover share (its own part is the stepper value below).
    const mineHere = (claimsByLine.get(li.id) ?? []).filter((c) => c.user_id === user?.id)
    const fixed = mineHere.reduce((s, c) => s + toMinorUnits(isStepperClaim(c) ? claimLeftoverAmount(c) : c.amount_owed, currency), 0)
    const qty = localSelections[li.id] ?? 0
    return sum + fixed + (qty > 0 ? toMinorUnits(myAmount(li, qty), currency) : 0)
  }, 0)

  // Rows someone else recorded for me (whole-unit, so the steppers can change them).
  const putDownByOthers = claims.filter((c) => c.user_id === user?.id && c.source === 'on_behalf' && c.created_by && c.created_by !== user.id)
  const putDownByNames = [...new Set(putDownByOthers.map((c) => labelOfUser(c.created_by, people, participants)))]
  const putDownMinor = putDownByOthers.reduce((sum, c) => sum + toMinorUnits(Math.max(0, c.amount_owed - claimLeftoverAmount(c)), currency), 0)
  const putDownLine = putDownByOthers.length > 0 ? `${putDownByNames.join(' and ')} put you down for ${formatMoneyMinor(putDownMinor, currency)}` : null
  const shareLine = shareLineId ? lineItems.find((l) => l.id === shareLineId) : null
  const shareExisting = shareLine ? [...new Set((claimsByLine.get(shareLine.id) ?? []).filter(hasOwnClaim).map((c) => c.user_id))] : []
  const shareProblem = shareLine && user ? sharePickProblem({ fullPower: canRecord, me: user.id, pick: sharePick, existing: shareExisting, lineSharedByAll: !!shareLine.shared_by_all }) : null
  const shareLocked = user ? lockedSharePeople({ fullPower: canRecord, me: user.id, people: people.map((p) => p.id) }) : new Set<string>()
  const shareReplaces = !!shareLine && hasDirectUnitClaims(shareLine, claimsByLine.get(shareLine.id) ?? [])
  const shareEach = shareLine && sharePick.length > 0 ? shareLineMinor(toMinorUnits(shareLine.total_amount, currency), sharePick) : null

  // Once the leftovers are shared every line is full: an own claim would be refused, so say so plainly instead of offering steppers.
  const payerFirstName = isPayer ? 'the person who paid' : labelOfUser(expense.paid_by, people, participants)
  const sharedOutNotice = !isReadOnly && !canRecord && everythingSharedOut(lineItems, claims, currency)

  const differs = (li: LineRow) => !!li.name_english && !!li.name_original && li.name_original !== li.name_english
  const tripName = trip?.name ?? 'the trip'
  // "Done" on Who had what: everything pending is already saved by the time this runs. Leave for the trip's Money (the trip page does
  // not remember a space, so going "back" would land on Today); unsaved taps on My items are guarded like any other leave.
  const leaveToMoney = () => confirmClose(() => navigate(moneySpaceUrl(resolution.tripId), { replace: true }))

  const viewOptions: Array<{ value: View; label: string }> = [
    { value: 'mine', label: 'My items' },
    ...(canWho ? [{ value: 'who' as View, label: 'Who had what' }] : []),
    ...(canRecord ? [{ value: 'overview' as View, label: 'Overview' }] : []),
  ]

  const shareRow = canRecord && resolution.code ? <ShareClaimLink code={resolution.code} title={expense.vendor_name || expense.description} /> : null
  const fullyClaimed = overallProgress.isFullyAllocated && unclaimed === 0
  const showSort = canRecord && !isReadOnly && unclaimed > 0
  const hasSummary = fullyClaimed || (!archived && isReadOnly) || showSort || !!shareRow
  const hasTapped = Object.values(localSelections).some((q) => q > 0)
  // Anything of their own, tapped here or put down for them (table items, which everyone has, do not count).
  const hasItems = hasTapped || claims.some((c) => c.user_id === user?.id && hasOwnClaim(c) && !lineItems.find((l) => l.id === c.line_item_id)?.shared_by_all)
  // A reply the viewer can still give. While it is open, the filled button is "That's everything" unless there are taps to save first.
  const replyOpen = showReplyBar && tableSupport.canReply && !isPayer && !isFrozen && myResponse === null

  return (
    <div className="min-h-screen bg-[var(--surface-page)] pb-32 has-[[data-pinned-foot=unpinned]]:pb-4">
      <OfflineBanner />
      <div className="mx-auto max-w-lg space-y-4 px-4 py-4">
        <Button variant="quiet" onClick={() => navigate(moneySpaceUrl(resolution.tripId))} leftIcon={<Icon name="back" size={20} />} className="max-w-full text-left">
          <span className="min-w-0 break-words">Back to {tripName}</span>
        </Button>
        <div className="space-y-2">
          <h1 className="break-words text-heading text-[var(--text-primary)]">{expense.vendor_name || expense.description}</h1>
          <p className="text-meta text-[var(--text-secondary)]">
            <MetaText parts={[formatDate(expense.payment_date), `Total ${formatMoney(expense.amount, currency)}`, `paid by ${payerName.toLowerCase() === 'you' ? 'you' : payerName}`]} />
          </p>
          {expense.receipt_url && (
            <Button variant="quiet" onClick={() => setShowReceiptLightbox(true)} leftIcon={<Icon name="receipt" size={20} />}>
              View receipt
            </Button>
          )}
        </div>

        {archived && (
          <Banner tone="warn" role="status">
            {ARCHIVED_BANNER}
          </Banner>
        )}

        {/* One summary: where the receipt stands, the rest nobody claimed, and the link. "Who had what" draws its own, with the running totals. */}
        {activeView !== 'who' && hasSummary && (
          <Card className="space-y-3">
            {fullyClaimed && <p className="text-body font-semibold text-[var(--text-success)]">Everything has been picked</p>}
            {!archived && isFrozen && <p className="text-body text-[var(--text-primary)]">Balances are frozen, so nobody can change what they had.</p>}
            {!archived && !isFrozen && isClosed && (
              <p className="text-body text-[var(--text-primary)]" role="status">
                This receipt is finished, so nothing can be changed.{' '}
                {canRecord ? 'Open Who had what and tap Reopen to change it.' : `Ask ${isPayer ? 'an organizer' : payerName} to reopen it if something is wrong.`}
              </p>
            )}
            {showSort && (
              <div className="space-y-2">
                <div>
                  <p className="text-body font-semibold text-[var(--text-primary)]">{formatMoneyMinor(unclaimed, currency)} isn't claimed</p>
                  <p className="text-meta text-[var(--text-secondary)]">{staysWithLine(payerName, isPayer)}</p>
                </div>
                {canLeftovers && (
                  <Button variant="secondary" fullWidth onClick={() => setShowLeftovers(true)}>
                    Sort out the rest
                  </Button>
                )}
              </div>
            )}
            {shareRow}
          </Card>
        )}

        {viewOptions.length > 1 && <SegmentedControl options={viewOptions} value={activeView} onChange={setView} fullWidth aria-label="View" />}

        {activeView === 'overview' && canRecord && <ClaimMatrix expense={expense} lineItems={lineItems} claims={claims} participants={participants} />}

        {activeView === 'who' && canWho && (
          <>
            <p className="text-meta text-[var(--text-secondary)]">
              You're setting what <strong>other people</strong> had. Each change is recorded as made by you
              {isPayer ? '' : ` (not ${payerName})`}.
            </p>
            <WhoHadWhat
              expense={expense}
              lineItems={lineItems}
              claims={claims}
              participants={participants}
              disabled={isFrozen}
              onOpenLeftovers={canLeftovers ? () => setShowLeftovers(true) : undefined}
              onDone={leaveToMoney}
              share={shareRow}
            />
          </>
        )}

        {activeView === 'mine' && (
          <>
            {/* While a reply is wanted, the rule in the card below says what to do. */}
            {(canRecord || (!isReadOnly && !(replyOpen && tableSupport.columns?.claimDeadline))) && (
              <p className="text-body text-[var(--text-secondary)]">
                {canRecord ? (
                  <>
                    These are <strong>your own</strong> items, {currentUserName.split(' ')[0]}.{canWho ? ' To set what other people had, use Who had what.' : ''}
                  </>
                ) : (
                  <>Tap the items you had.</>
                )}
              </p>
            )}

            {showReplyBar && user && tableSupport.columns && (
              <ClaimReplyBar
                tripId={resolution.tripId}
                expenseId={expense.id}
                userId={user.id}
                columns={tableSupport.columns}
                response={myResponse}
                isPayer={isPayer}
                hasOwnItems={claims.some((c) => c.user_id === user.id && hasOwnClaim(c) && !lineItems.find((l) => l.id === c.line_item_id)?.shared_by_all)}
                putDownLine={null}
                canReply={tableSupport.canReply}
                deadlinePassed={tableSupport.replyClosedReason === 'deadline_passed'}
                frozen={isFrozen}
                payerName={isPayer ? undefined : payerName}
                canReopen={canRecord}
                primary={replyOpen}
                saveFirst={isDirty ? handleSave : undefined}
                saving={saveClaims.isPending}
                footerSlot={footerSlot}
                hideDone={isDirty}
                tripZone={trip ? tripZone(trip) : null}
                onAnswer={() => (answeredFrom.current = { was: myResponse })}
              />
            )}

            {putDownByOthers.length > 0 && (
              <Banner>
                {tableSupport.canReply ? `${putDownLine}. Change anything that's wrong.` : `${putDownByNames.join(' and ')} put you down for these. Change anything that's wrong.`}
              </Banner>
            )}

            {sharedOutNotice && (
              <Banner>
                <p>Everything on this receipt has been shared out — ask {payerFirstName} if something&apos;s wrong.</p>
                <p className="text-meta text-[var(--text-secondary)]">You can still take yourself off an item you are on with “Not mine”.</p>
              </Banner>
            )}

            {kept.restored && isDirty && !isReadOnly && <Banner role="status">Your picks were kept. Save them when you're ready.</Banner>}
            {kept.dropped && <Banner role="status">Some items are no longer on this receipt, so those picks were dropped.</Banner>}

            {lineItems.some(differs) && (
              <Button variant="quiet" size="sm" aria-pressed={showOriginal} onClick={() => setShowOriginal((v) => !v)}>
                {showOriginal ? 'Hide the original' : 'Show the original'}
              </Button>
            )}

            <Card noPadding>
              <ul id="claim-items" ref={stayPut} className="divide-y divide-[var(--border-subtle)]">
                {lineItems.map((li) => {
                  const claimsForLine = claimsByLine.get(li.id) || []
                  const summary = summarizeLineClaims(li, claimsForLine, user?.id)
                  const myQty = localSelections[li.id] ?? 0
                  const maxQty = maxClaimableQuantity(summary)
                  const name = li.name_english || li.name_original
                  const myFixed = claimsForLine.filter((c) => c.user_id === user?.id && !isStepperClaim(c))
                  const myShared = myFixed.filter(hasOwnClaim)
                  // ONE row per person and line: the leftover share is a part of it (any of my rows on this line may carry one).
                  const myLeftoverAmount = claimsForLine.filter((c) => c.user_id === user?.id).reduce((s, c) => s + claimLeftoverAmount(c), 0)
                  const sharers = claimsForLine.filter(hasOwnClaim)
                  const sharerQuantities = [...new Set(sharers.map((c) => c.user_id))].map((id) => sharers.filter((c) => c.user_id === id).reduce((s, c) => s + claimOwnQuantity(c), 0))
                  const othersText = claimsForLine
                    .filter((c) => c.user_id !== user?.id && hasOwnClaim(c))
                    .map((c) => `${labelOfUser(c.user_id, people, participants)} ${formatClaimQuantity(claimOwnQuantity(c))}`)
                    .join(' · ')
                  const putDownHere = myQty > 0 && putDownByOthers.some((c) => c.line_item_id === li.id)
                  const canStep = !isReadOnly && li.quantity > 0 && myShared.length === 0
                  const single = li.quantity === 1
                  const canMore = myQty + 1 <= maxQty + 0.005
                  // Somebody else claimed it, or the receipt closed, while this pick was waiting: the line says so and the pick stays.
                  const overtaken = changedLineIds.includes(li.id) ? <OverTaken closed={isClosed} mine={myQty} free={maxQty} /> : null
                  // A person who is neither payer nor organiser cannot share an item somebody else claimed part of on their own.
                  const othersOnLine = [...new Set(sharers.map((c) => c.user_id))].filter((id) => id !== user?.id)
                  const cannotShare =
                    !isReadOnly && !canRecord && isTagged && !!user && myShared.length === 0 && myQty === 0 && !li.shared_by_all && othersOnLine.length > 0 &&
                    !!sharePickProblem({ fullPower: false, me: user.id, pick: [...othersOnLine, user.id], existing: othersOnLine, lineSharedByAll: false, othersSplitUnequal: !lineIsEqualSplit(li, claimsForLine, currency) })

                  return (
                    <li key={li.id} data-stay="" className="flex items-start gap-2 p-4">
                      {canStep && single && (
                        <span className="-ml-2 -mt-2 shrink-0">
                          <TickCircle checked={myQty > 0} label={`I had ${name}`} disabled={myQty === 0 && !canMore} onChange={(on) => updateQuantity(li.id, on ? 1 : 0)} />
                        </span>
                      )}
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-start justify-between gap-3">
                          <p className="min-w-0 break-words text-body font-semibold text-[var(--text-primary)]">
                            <span className="font-normal tabular-nums text-[var(--text-muted)]">{li.line_number}.</span> {name}
                          </p>
                          <span className="shrink-0 text-body font-medium tabular-nums text-[var(--text-primary)]">{formatMoney(li.total_amount, currency)}</span>
                        </div>
                        {showOriginal && differs(li) && (
                          // Original receipt text so people can match the app against the paper bill (any language).
                          <p className="break-words text-meta text-[var(--text-secondary)]">{li.name_original}</p>
                        )}
                        <p className="break-words text-meta text-[var(--text-muted)]">
                          {summary.available > 0 ? `${formatClaimQuantity(summary.available)} of ${formatClaimQuantity(li.quantity)} left` : 'all picked'}
                          {othersText ? ` · ${othersText}` : ''}
                        </p>

                        {myQty > 0 && (
                          <p className="text-meta font-semibold text-[var(--text-primary)]">
                            You: {myQty}/{formatClaimQuantity(li.quantity)} — {formatMoney(myAmount(li, myQty), currency)}
                            {putDownHere && ` · put down by ${putDownByNames.join(' and ')}`}
                          </p>
                        )}

                        {myShared.length > 0 && (
                          <p className="text-meta font-semibold text-[var(--text-primary)]">
                            You: {describeMyShare({ myQuantity: myShared.reduce((s, c) => s + claimOwnQuantity(c), 0), lineQuantity: li.quantity, allQuantities: sharerQuantities })} —{' '}
                            {formatMoney(myShared.reduce((s, c) => s + claimOwnAmount(c), 0), currency)}
                            {myShared[0].created_by && myShared[0].created_by !== user?.id && ` · put down by ${labelOfUser(myShared[0].created_by, people, participants)}`}
                          </p>
                        )}

                        {overtaken}
                        {cannotShare && maxQty < 0.995 && (
                          <p className="text-meta text-[var(--text-secondary)]">{claimedByLine(othersOnLine.map((id) => labelOfUser(id, people, participants)), payerName)}</p>
                        )}

                        {myLeftoverAmount > 0 && <p className="text-meta text-[var(--text-secondary)]">{formatMoney(myLeftoverAmount, currency)} added to you from the leftovers</p>}

                        <div className="flex flex-wrap items-center gap-2 empty:hidden">
                          {canStep && !single && (
                            // In pixels, not rem: the two buttons grow with the text, the space between them must not push "+" off the card.
                            <div className="flex flex-wrap items-center gap-[8px]">
                              <button
                                type="button"
                                onClick={() => updateQuantity(li.id, Math.max(0, myQty - 1))}
                                disabled={myQty <= 0}
                                aria-label={`One fewer ${name}`}
                                className={`flex h-11 w-11 items-center justify-center rounded-control border border-[var(--border-control)] text-heading ${DISABLED_LOOK}`}
                              >
                                −
                              </button>
                              <span className="min-w-[32px] text-center text-body tabular-nums">{myQty}</span>
                              <button
                                type="button"
                                onClick={() => updateQuantity(li.id, Math.min(Math.floor(maxQty + 0.005), myQty + 1))}
                                disabled={!canMore}
                                aria-label={`One more ${name}`}
                                className={`flex h-11 w-11 items-center justify-center rounded-control border border-[var(--border-control)] text-heading ${DISABLED_LOOK}`}
                              >
                                +
                              </button>
                            </div>
                          )}
                          {!isReadOnly && myShared.length > 0 && (
                            <>
                              {canSharePick && canRecord && (
                                <Button variant="quiet" size="sm" onClick={() => openSharePicker(li)}>
                                  Change
                                </Button>
                              )}
                              <Button variant="quiet" size="sm" onClick={() => takeMeOff(li)}>
                                Not mine
                              </Button>
                            </>
                          )}
                          {!isReadOnly && canSharePick && canRecord && myShared.length === 0 && (
                            <Button variant="quiet" size="sm" onClick={() => openSharePicker(li)}>
                              I shared this
                            </Button>
                          )}
                          {!isReadOnly && canSharePick && !canRecord && isTagged && !cannotShare && myShared.length === 0 && myQty === 0 && !li.shared_by_all && sharers.some((c) => c.user_id !== user?.id) && (
                            <Button variant="quiet" size="sm" onClick={() => toggleSelf(li, true)}>
                              I had some of this too
                            </Button>
                          )}
                        </div>
                      </div>
                    </li>
                  )
                })}
              </ul>
            </Card>

            {!isReadOnly && (
              <ClaimFoot className="pt-3">
                <div ref={stayInFoot} data-stay="" className="mx-auto flex max-w-lg items-center gap-3 pb-3">
                  <div className="shrink-0">
                    <p className="text-meta text-[var(--text-muted)]">Your total</p>
                    <p className="text-body font-semibold tabular-nums text-[var(--text-primary)]">{formatMoneyMinor(myTotalMinor, currency)}</p>
                  </div>
                  <div className="flex min-w-0 flex-1 justify-end">
                    {/* One button at a time: "Save my items" while something is unsaved (or there is no reply to give), else "That's everything". */}
                    {replyOpen && !isDirty ? (
                      <div ref={setFooterSlot} className="flex min-w-0 flex-1" />
                    ) : (
                      <Button
                        variant="primary"
                        onClick={handleSave}
                        isLoading={saveClaims.isPending}
                        blocked={!isDirty && hasItems ? { text: 'Nothing new to save.' } : null}
                        missing={!isDirty && !hasItems ? { text: 'Tap the items you had first.', field: 'claim-items' } : null}
                      >
                        Save my items
                      </Button>
                    )}
                  </div>
                </div>
              </ClaimFoot>
            )}
          </>
        )}
      </div>

      {showReceiptLightbox && expense.receipt_url && (
        <ReceiptLightbox path={expense.receipt_url} title={expense.vendor_name || expense.description} onClose={() => setShowReceiptLightbox(false)} />
      )}

      {canLeftovers && (
        <LeftoversSheet isOpen={showLeftovers} onClose={() => setShowLeftovers(false)} expense={expense} participants={participants} unclaimedMinor={unclaimed} />
      )}

      <ConfirmDiscardSheet
        isOpen={guardProps.showConfirm}
        onKeep={guardProps.onKeep}
        onDiscard={() => {
          // Thrown away on purpose: they must not come back as "kept".
          if (draftKey && userId) clearDraft(draftKey, userId)
          guardProps.onDiscard()
        }}
      />

      <Modal isOpen={!!shareLine} onClose={() => setShareLineId(null)} title="Who shared this?">
        {shareLine && (
          <div className="space-y-4">
            <p className="text-body text-[var(--text-secondary)]">
              {shareLine.name_english || shareLine.name_original} is split equally between the people you pick
              {shareEach && sharePick.length > 1 ? ` (${sharePick.length} ways, about ${formatMoneyMinor(Math.max(...shareEach.values()), currency)} each)` : ''}.
            </p>
            <div id="share-people" className="flex flex-wrap gap-2 rounded-control" role="group" aria-label="Who shared it">
              {people.map((p) => {
                const on = sharePick.includes(p.id)
                const locked = shareLocked.has(p.id)
                return (
                  <Chip
                    key={p.id}
                    mark
                    selected={on}
                    title={p.fullName}
                    aria-label={`${p.id === user?.id ? 'Me' : p.fullName}${locked ? ', has to stay on this item' : ''}`}
                    disabled={locked || (!!shareLine.shared_by_all && !canRecord)}
                    onClick={() => setSharePick((prev) => (on ? prev.filter((x) => x !== p.id) : [...prev, p.id]))}
                    className="min-h-11 max-w-full break-words text-left disabled:opacity-100"
                  >
                    {p.id === user?.id ? 'Me' : p.label}
                  </Chip>
                )
              })}
            </div>
            {shareProblem && <p className="text-meta text-[var(--text-secondary)]" role="status">{shareProblem}</p>}
            {shareReplaces && !shareProblem && <p className="text-meta text-[var(--text-secondary)]">{REPLACES_OWN_ENTRIES_WARNING} Everyone you pick gets an equal share instead.</p>}
            <div className="flex flex-wrap items-start justify-end gap-2">
              <Button variant="quiet" onClick={() => setShareLineId(null)}>
                Not now
              </Button>
              <Button variant="primary" onClick={confirmShare} isLoading={setClaims.isPending} missing={shareProblem ? { text: 'Change who shared it first.', field: 'share-people' } : null}>
                {shareReplaces ? 'Replace and save' : 'Save'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
