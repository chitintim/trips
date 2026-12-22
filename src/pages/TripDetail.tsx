import { friendlyMessage } from '../lib/errors/friendlyError'
import { formatDateRange, useTripToday } from '../lib/time'
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useParams, useNavigate, useLocation, useSearchParams } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { useTripPermissions } from '../hooks/useTripPermissions'
import { rememberTripArrival, stepsBackToLeave, currentHistoryIndex } from './tripNavigation'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { Button, Spinner, Skeleton, Modal, useToast } from '../components/ui'
import { SheetKeyScope, sheetHistoryDepth } from '../components/ui/Modal'
import { AddParticipantModal } from '../components'
import { ProfileModal } from '../components/ProfileModal'
import { CalendarLinkSheet } from '../features/calendar/CalendarLinkPanel'
import { signOutAndLeave } from '../lib/signOut'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { LoadFailure } from '../components/LoadFailure'
import { AppShell, StageRail, TodoPill } from '../components/layout'
import type { AppShellTabItem } from '../components/layout'
import { getTripAccentStyle } from '../components/layout/tripAccent'
import { useTrip, useParticipants, useCurrentUserRow, type ParticipantWithUser } from '../lib/queries/useTrip'
import { CreateTripWizard } from '../features/dashboard'
import { useTripRealtime } from '../lib/queries/useTripRealtime'
import { useTodos } from '../lib/queries/useTodos'
import { useSections } from '../lib/queries/usePlanning'
import { useTimeline } from '../lib/queries/useTimeline'
import { answerTodoList } from '../lib/todos/computeTodos'
import { isTripFinished, isOwnChoice } from '../lib/answers/answers'
import { useExpenses } from '../lib/queries/useExpenses'
import { useSettlements } from '../lib/queries/useSettlements'
import { useQueryClient } from '@tanstack/react-query'
import { queryKeys } from '../lib/queries/queryKeys'
import { getTripStatusLabel } from '../lib/tripStatus'
import { effectiveTripStage } from '../lib/tripStage'
import { daysUntil } from '../lib/dates'
import { useElementHeight } from '../lib/useElementHeight'
import { earliestOwnTravelDate } from '../features/people/lib/travelDetails'
import { setOffLine } from '../features/people/lib/setOffLine'
import {
  planDeepLink,
  deepLinkMustWait,
  fallbackDeepLinkPlan,
  resolveOpenParam,
  stripDeepLinkParams,
  spaceFromParam,
  spacePath,
  reopenableSheetFromSearch,
  type DeepLinkContext,
  type DeepLinkPlan,
  type OpenTarget,
  type SpaceId,
} from './tripDeepLinks'

import { todayTabConfig } from '../features/today'
import { planTabConfig, AddToPlanSheet, AnswerFlow } from '../features/plan'
import { useAddIntents } from '../features/plan/lib/useAddToPlanSave'
import type { PlanFocus } from '../features/plan'
import { QuestionManageSheet } from '../features/decisions'
import { peopleTabConfig, StatusModal, TravelDetailsSheet } from '../features/people'
import { OPEN_QUICK_CAPTURE_EVENT } from '../features/timeline'
import { OrganizerConsole } from '../features/organizer'
import { ActionsSheet } from '../features/actions'
import { retroConfig } from '../features/retrospective'
import { chatEntryConfig, LazyChatSheet } from '../features/chat'
import { useChatAvailability } from '../features/chat/lib/useChatSettings'
import { AssistantTripSettings } from '../features/chat/components/AssistantTripSettings'
import { MoneySpace, QuickCaptureSheet } from '../features/expenses'
import { ADD_EXPENSE_LABEL, ADD_EXPENSE_NAV_ICON } from '../features/expenses/quick-capture/addExpenseEntry'
import { MarkPaidSheet } from '../features/expenses/settle-up/MarkPaidSheet'
import { TripLifecycleSheets, lifecycleMenu, tripWriteState, ARCHIVED_BANNER, ARCHIVED_REFUSAL, FROZEN_REFUSAL, isHiddenByMe, useSetTripHidden, type LifecycleSheet } from '../features/trip-lifecycle'

/**
 * v2.1 navigation (UX_REDESIGN.md): four spaces only — Today · Plan ·
 * Money · People — plus a context-aware FAB. The in-page tab strip is GONE;
 * the mobile bottom bar holds exactly the four spaces, the desktop sidebar
 * adds Console (organizers). Console, Recap and Chat are launched surfaces
 * (sheets), not tabs.
 */
const SPACE_IDS: SpaceId[] = ['today', 'plan', 'money', 'people']

const SPACE_META: Record<SpaceId, { label: string; icon: string }> = {
  today: { label: todayTabConfig.label, icon: todayTabConfig.icon },
  plan: { label: planTabConfig.label, icon: planTabConfig.icon },
  money: { label: 'Money', icon: '💰' },
  people: { label: peopleTabConfig.label, icon: peopleTabConfig.icon },
}

/** Legacy ?tab= ids (v2.0 links, claim links, old bookmarks) → v2.1 spaces. */
const LEGACY_TAB_TO_SPACE: Record<string, SpaceId> = {
  brief: 'today',
  home: 'today',
  today: 'today',
  notes: 'today',
  decisions: 'plan',
  timeline: 'plan',
  map: 'plan',
  plan: 'plan',
  money: 'money',
  expenses: 'money',
  'my-spending': 'money',
  'settle-up': 'money',
  people: 'people',
  // The standalone Checklist sub-tab is gone (v2.2: it's now the "Bring
  // list" segment of the Actions sheet) — old links land on Today rather
  // than a People tab strip position that no longer exists.
  checklist: 'today',
}

/** DOM id Today puts on its "Your to-dos" card (read by the todos deep link and the Today button). */
const YOUR_TODOS_ANCHOR_ID = 'your-todos'

/** How long a pending ?open= waits for the trip's data before giving up with a toast. */
const DEEP_LINK_DATA_TIMEOUT_MS = 8000

const DEEP_LINK_UNKNOWN_TOAST = "That link didn't open anything."

/**
 * The trip screen. Keyed by trip id so moving from one trip to another (a link, Back) starts from a clean state: no
 * open sheet, to-do hand-off or scroll position carried over from the last trip.
 *
 * Address: `/:tripId` is Today, `/:tripId/plan|money|people` the other spaces. Each tab change is a history entry, so
 * Back steps back through the tabs you visited and only then leaves the trip. Open sheets add their own entries (see
 * components/ui/Modal/modalStack.ts), so Back closes the top sheet first. `?open=` links still work as one-shot links.
 */
/** The sheets a link can open that exist only to write something. */
const WRITE_SHEETS: ReadonlySet<string> = new Set(['rsvp', 'answer', 'travel-details', 'add-participant', 'add-to-plan', 'mark-paid', 'manage-question'])

export function TripDetail() {
  const { tripId } = useParams<{ tripId: string }>()
  return <TripDetailScreen key={tripId} />
}

function TripDetailScreen() {
  const { tripId, space: spaceParam } = useParams<{ tripId: string; space?: string }>()
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const { user } = useAuth()
  const queryClient = useQueryClient()

  const { data: trip = null, isLoading: tripLoading, isError: tripError, error: tripErrorValue, refetch: refetchTrip } = useTrip(tripId)
  const { data: currentUserRow } = useCurrentUserRow(user?.id)
  const { data: participants = [], isLoading: participantsLoading } = useParticipants(tripId)
  const { data: expensesData } = useExpenses(tripId)
  // Same cache the to-dos snapshot reads, so a just-created settlement is found.
  const { data: settlementsData } = useSettlements(tripId)
  const loading = tripLoading || participantsLoading

  // One realtime subscription per trip — mounted exactly once, here.
  useTripRealtime(tripId)

  // Which space is showing comes from the address, so a refresh keeps your place and Back steps through the tabs.
  const routeSpace = spaceFromParam(spaceParam)
  const activeSpace: SpaceId = routeSpace ?? 'today'
  useDocumentTitle(trip ? `${SPACE_META[activeSpace].label} · ${trip.name}` : null)
  // An address with a space we do not have (`/trip/nonsense`) lands on the trip's Today.
  useEffect(() => {
    if (tripId && spaceParam && !routeSpace) navigate(spacePath(tripId, 'today'), { replace: true })
  }, [tripId, spaceParam, routeSpace, navigate])
  // The history position this screen was reached at, to work out how far "back to my trips" is.
  const arrivalIndex = useRef<number | null>(null)
  if (arrivalIndex.current === null && tripId) arrivalIndex.current = rememberTripArrival(tripId)
  /** A tab tap pushes a history entry (Back steps back through tabs); `replace` is for links that are landing, not browsing. */
  const goSpace = useCallback(
    (space: SpaceId, opts: { replace?: boolean } = {}) => {
      if (!tripId) return
      if (!opts.replace && space === activeSpace) return
      navigate(spacePath(tripId, space), { replace: opts.replace })
    },
    [tripId, activeSpace, navigate]
  )
  /** The header's Back arrow: to wherever the person came from (the dashboard), undoing the tabs and sheets visited since. */
  const leaveTrip = () => {
    const steps = stepsBackToLeave(arrivalIndex.current ?? 0, currentHistoryIndex(), sheetHistoryDepth(arrivalIndex.current ?? 0))
    if (steps === null) navigate('/', { replace: true })
    else navigate(-steps)
  }
  // Whether a pending ?open= came from the address (a landing: replace) or from inside the app (a tap: push).
  const openFromAddress = useRef(true)
  // Legacy ?tab=my-spending / ?tab=settle-up deep links (and needs-attention
  // strip taps) still need to land on the right PUSHED SCREEN inside
  // MoneySpace, not just the Money space itself (UX_REDESIGN.md Part 4 #1
  // "Legacy ?tab= mappings for money sub-tabs should still land sensibly").
  // A counter (not just the screen id) forces MoneySpace to remount its
  // effect even when the same legacy link is opened twice in a row.
  const [moneyInitialScreen, setMoneyInitialScreen] = useState<{ screen: 'settle-up' | 'my-spending' | null; nonce: number }>({
    screen: null,
    nonce: 0,
  })
  // One to-do engine for the whole screen: the header pill, the FAB and the
  // ?open= router all read this, so they can never disagree with Today.
  const { todos, count: todoCount, hasOverdue: todosOverdue, isLoading: todosLoading, isError: todosError, snapshot } = useTodos(tripId)
  const { showToast } = useToast()
  const { data: sectionsData } = useSections(tripId)
  const { data: timelineData } = useTimeline(tripId)
  // ?open= target parsed from the URL, waiting for the trip's data to load
  // before it is routed (a stale-id check against half-loaded data would
  // wrongly fail soft).
  const [pendingOpen, setPendingOpen] = useState<OpenTarget | null>(null)
  const [answerSectionIds, setAnswerSectionIds] = useState<string[] | null>(null)
  const [markPaidSettlementId, setMarkPaidSettlementId] = useState<string | null>(null)
  const [todosScrollNonce, setTodosScrollNonce] = useState(0)
  // ?open=decide:<sectionId> / book:<optionId> -> that question's Manage sheet, opened into Decide / Mark booked.
  const [manageRequest, setManageRequest] = useState<{ sectionId: string; mode: 'decide' | 'book'; optionId?: string } | null>(null)
  // Hand-offs for deep links that target something a space owns: the Plan
  // opens an item / highlights a question, Money scrolls to a payment, the
  // To-dos sheet flashes a row. `nonce` re-fires the same link twice in a row.
  const [planFocus, setPlanFocus] = useState<PlanFocus | null>(null)
  const [moneyConfirm, setMoneyConfirm] = useState<{ id: string | null; nonce: number }>({ id: null, nonce: 0 })
  const [actionsHighlightId, setActionsHighlightId] = useState<string | undefined>(undefined)

  const myParticipant = participants.find((p) => p.user_id === user?.id) || null
  const { canManageTrip: isOrganizer, isSiteAdmin } = useTripPermissions(trip)
  // Archived = read-only for everyone, frozen balances = no new expenses (the database refuses the writes): one rule, tripWriteState.
  const write = tripWriteState(trip, { isSiteAdmin, isTripOrganizer: myParticipant?.role === 'organizer' })
  const archived = write.archived
  const [lifecycleSheet, setLifecycleSheet] = useState<LifecycleSheet | null>(null)
  const setHidden = useSetTripHidden()
  // The Add entry shows whenever the Add menu would offer something (organisers: everything; members who are coming: their own plans and ideas).
  const canAdd = useAddIntents(trip).intents.length > 0

  const [editModalOpen, setEditModalOpen] = useState(false)
  const [addParticipantModalOpen, setAddParticipantModalOpen] = useState(false)
  const [chatOpen, setChatOpen] = useState(false)
  const [assistantSettingsOpen, setAssistantSettingsOpen] = useState(false)
  // Fails open: chat is shown while this loads and whenever it cannot be read.
  const { chatOn, availability: chatAvailability, isLoading: chatLoading } = useChatAvailability(trip?.id)
  // `?sheet=` in the address reopens the sheets that only show things (never a form with typed-in text).
  const [restoredSheet] = useState(() => (typeof window === 'undefined' ? null : reopenableSheetFromSearch(window.location.search)))
  const [consoleOpen, setConsoleOpen] = useState(restoredSheet === 'console')
  const [recapOpen, setRecapOpen] = useState(restoredSheet === 'recap')
  const [actionsOpen, setActionsOpen] = useState(restoredSheet === 'todos')
  const [actionsInitialSegment, setActionsInitialSegment] = useState<'actions' | 'bring'>('actions')
  const [overflowOpen, setOverflowOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [signOutConfirmOpen, setSignOutConfirmOpen] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  // Shadow under the header once the page has moved (the trip details scroll away beneath it).
  const [scrolled, setScrolled] = useState(false)
  const [headerRef, headerHeight] = useElementHeight()
  const [rsvpOpen, setRsvpOpen] = useState(false)
  const [travelDetailsOpen, setTravelDetailsOpen] = useState(false)
  const [addToPlanOpen, setAddToPlanOpen] = useState(false)
  // Organiser setup "Ask the group your first question" opens the sheet in vote mode.
  const [addToPlanAsQuestion, setAddToPlanAsQuestion] = useState(false)
  const [quickCaptureOpenCount, setQuickCaptureOpenCount] = useState(0)
  const [quickCaptureOpen, setQuickCaptureOpen] = useState(false)
  const overflowRef = useRef<HTMLDivElement>(null)
  const overflowTriggerRef = useRef<HTMLButtonElement>(null)
  const overflowMenuRef = useRef<HTMLDivElement>(null)

  const refetchTripData = () => {
    if (!tripId) return
    queryClient.invalidateQueries({ queryKey: queryKeys.tripDetail(tripId) })
    queryClient.invalidateQueries({ queryKey: queryKeys.participants(tripId) })
  }

  // ?tab= deep links (legacy ids included) land on the right space; the
  // console/recap sheets are directly linkable too. Money's old sub-tab ids
  // ('my-spending', 'settle-up') additionally open the matching pushed
  // screen inside MoneySpace instead of just landing on the feed.
  //
  // ?open= is a sibling for links that need to land on a specific SHEET
  // rather than just a space (e.g. an action note's "fill in your flights"
  // link opening travel details directly) — see tripDeepLinks.ts.
  // The reopened `?sheet=` is removed from the address first (before any sheet registers its own entry), so Back from
  // the sheet lands on a clean trip address.
  useLayoutEffect(() => {
    const url = new URL(window.location.href)
    if (!url.searchParams.has('sheet')) return
    url.searchParams.delete('sheet')
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
  }, [])

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    const tabParam = searchParams.get('tab')
    const openParam = searchParams.get('open')
    if (!tabParam && !openParam) return

    let landOn: SpaceId | null = null
    if (tabParam === 'organizer' || tabParam === 'console') setConsoleOpen(true)
    else if (tabParam === 'retro') setRecapOpen(true)
    else if (tabParam && LEGACY_TAB_TO_SPACE[tabParam]) {
      landOn = LEGACY_TAB_TO_SPACE[tabParam]
      if (tabParam === 'my-spending' || tabParam === 'settle-up') {
        setMoneyInitialScreen((prev) => ({ screen: tabParam, nonce: prev.nonce + 1 }))
      }
    }

    if (openParam) {
      const target = resolveOpenParam(openParam)
      if (target) {
        openFromAddress.current = true
        setPendingOpen(target)
      } else showToast({ type: 'info', message: DEEP_LINK_UNKNOWN_TOAST })
    }

    // One-shot: drop the params so a refresh (or back) doesn't reopen the sheet. An old ?tab= link becomes the
    // matching address (/trip/money) in the same step, replacing the entry rather than adding one.
    const rest = stripDeepLinkParams(searchParams.toString())
    navigate(
      { pathname: landOn && tripId ? spacePath(tripId, landOn) : location.pathname, search: rest ? `?${rest}` : '' },
      { replace: true }
    )
  }, [searchParams, navigate, location.pathname, tripId, showToast])

  // -------------------------------------------------------------------------
  // ?open= routing. The pure table lives in tripDeepLinks.ts (planDeepLink);
  // here we only build its read-only view of the data and apply the result to
  // the sheet state this component already owns.
  // -------------------------------------------------------------------------
  const deepLinkContext = useMemo<DeepLinkContext | null>(() => {
    if (!trip || !snapshot) return null
    const sections = snapshot.sections.map((s) => ({
      id: s.id,
      status: s.status,
      hasLiveOptions: s.options.some((o) => o.status !== 'cancelled'),
    }))
    const liveBookingOptionIds = new Set((snapshot.bookings ?? []).filter((b) => b.option_id && b.status !== 'cancelled').map((b) => b.option_id as string))
    const options = snapshot.sections.flatMap((s) => s.options.map((o) => ({ id: o.id, sectionId: s.id, booked: o.status === 'booked' || liveBookingOptionIds.has(o.id) })))
    const ownChoiceSectionIds = new Set(snapshot.sections.filter((s) => isOwnChoice(s)).map((s) => s.id))
    const itemIds = new Set<string>()
    for (const e of timelineData ?? []) itemIds.add(e.id)
    for (const s of snapshot.sections) for (const o of s.options) itemIds.add(o.id)
    return {
      userId: user?.id ?? null,
      isOrganizer,
      isParticipant: !!myParticipant,
      tripFinished: isTripFinished(trip),
      participantCount: participants.length,
      sections,
      answerSectionIds: answerTodoList(todos).map((t) => t.entityId),
      actionIds: new Set(snapshot.actions.map((a) => a.id)),
      checklistIds: new Set(snapshot.checklists.map((c) => c.id)),
      settlements: snapshot.settlements,
      expenses: (expensesData?.expenses ?? []).map((e) => ({ id: e.id, claimCode: e.allocation_link?.code ?? null, paidBy: e.paid_by })),
      itemIds,
      options,
      ownChoiceSectionIds,
      chatEnabled: chatOn,
    }
  }, [trip, snapshot, timelineData, user?.id, isOrganizer, myParticipant, participants.length, todos, expensesData, chatOn])

  const applyDeepLinkPlan = (plan: DeepLinkPlan) => {
    // A link to a form that writes must not open it on an archived trip: say why instead.
    if (write.readOnly && plan.open && WRITE_SHEETS.has(plan.open.sheet)) {
      goSpace(plan.space, { replace: openFromAddress.current })
      showToast({ type: 'info', message: ARCHIVED_REFUSAL })
      return
    }
    // `?open=ask` opens the assistant over the current space instead of switching to Today.
    // A link that lands from the address replaces the entry; a link tapped inside the app (an assistant card) is a step you can Back out of.
    if (plan.open?.sheet !== 'ask') goSpace(plan.space, { replace: openFromAddress.current })
    if (plan.toast) showToast({ type: 'info', message: plan.toast })
    const sheet = plan.open
    if (!sheet) return
    switch (sheet.sheet) {
      case 'rsvp':
        setRsvpOpen(true)
        break
      case 'answer':
        setAnswerSectionIds(sheet.sectionIds)
        break
      case 'actions':
        setActionsHighlightId(sheet.highlightId)
        setActionsInitialSegment(sheet.segment)
        setActionsOpen(true)
        break
      case 'travel-details':
        setTravelDetailsOpen(true)
        break
      case 'settle-up':
        setMoneyInitialScreen((prev) => ({ screen: 'settle-up', nonce: prev.nonce + 1 }))
        break
      case 'confirm-payment':
        setMoneyConfirm((prev) => ({ id: sheet.settlementId, nonce: prev.nonce + 1 }))
        setMoneyInitialScreen((prev) => ({ screen: 'settle-up', nonce: prev.nonce + 1 }))
        break
      case 'plan-item':
        setPlanFocus((prev) => ({ kind: 'item', id: sheet.id, nonce: (prev?.nonce ?? 0) + 1 }))
        break
      case 'plan-question':
        setPlanFocus((prev) => ({ kind: 'question', id: sheet.id, nonce: (prev?.nonce ?? 0) + 1 }))
        break
      case 'manage-question':
        // Organiser to-dos (Decide / Tie / Book): the question's Manage sheet, straight into the step.
        setManageRequest({ sectionId: sheet.id, mode: sheet.mode, optionId: sheet.optionId })
        break
      case 'mark-paid':
        setMarkPaidSettlementId(sheet.settlementId)
        break
      case 'claim':
        navigate(`/claim/${encodeURIComponent(sheet.code)}${sheet.assign ? '?assign=1' : ''}`)
        break
      case 'add-participant':
        setAddParticipantModalOpen(true)
        break
      case 'add-to-plan':
        // Participants cannot save to the plan, so the link opens nothing for them.
        if (!isOrganizer) break
        setAddToPlanAsQuestion(sheet.asQuestion === true)
        setAddToPlanOpen(true)
        break
      case 'scroll-todos':
        setTodosScrollNonce((n) => n + 1)
        break
      case 'ask':
        if (chatOn) setChatOpen(true)
        break
    }
  }

  useEffect(() => {
    if (!pendingOpen || !deepLinkContext || todosLoading) return
    // ?open=ask waits for the assistant's availability (off => opens nothing; error/missing => opens).
    if (deepLinkMustWait(pendingOpen, { chatLoading })) return
    setPendingOpen(null)
    applyDeepLinkPlan(planDeepLink(pendingOpen, deepLinkContext))
    // applyDeepLinkPlan only calls state setters, navigate and showToast.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingOpen, deepLinkContext, todosLoading, chatLoading])

  // The link must never fail silently: if the data errors or never finishes
  // loading (the router above waits for ALL of it), land on Today with a toast.
  useEffect(() => {
    if (!pendingOpen) return
    const fallback = () => {
      setPendingOpen(null)
      applyDeepLinkPlan(fallbackDeepLinkPlan(pendingOpen))
    }
    if (todosError) {
      fallback()
      return
    }
    const timer = setTimeout(fallback, DEEP_LINK_DATA_TIMEOUT_MS)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingOpen, todosError])

  // "Your to-dos": scroll Today's card into view. Today renders it under
  // id="your-todos" (hook-up for slice 1C); until that anchor exists on the
  // page, fall back to the to-dos sheet so the pill always opens something.
  useEffect(() => {
    if (todosScrollNonce === 0) return
    let tries = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const attempt = () => {
      const el = document.getElementById(YOUR_TODOS_ANCHOR_ID)
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' })
        // Brief highlight so the link gives feedback even when already in view or empty.
        const prev = {
          shadow: el.style.boxShadow,
          transition: el.style.transition,
        }
        el.style.transition = 'box-shadow 300ms ease'
        el.style.boxShadow = '0 0 0 3px rgba(59, 130, 246, 0.55)'
        setTimeout(() => {
          el.style.boxShadow = prev.shadow
          setTimeout(() => (el.style.transition = prev.transition), 350)
        }, 1500)
        return
      }
      // Today shows a skeleton until its data loads, so allow a few seconds.
      if (++tries > 60) {
        setActionsHighlightId(undefined)
        setActionsInitialSegment('actions')
        setActionsOpen(true)
        return
      }
      timer = setTimeout(attempt, 60)
    }
    attempt()
    return () => clearTimeout(timer)
  }, [todosScrollNonce])

  // Any empty-state "paste a booking" CTA across the app can ask for
  // quick-capture without importing the expenses feature or the shell.
  useEffect(() => {
    const handler = () => setQuickCaptureOpen(true)
    window.addEventListener(OPEN_QUICK_CAPTURE_EVENT, handler)
    return () => window.removeEventListener(OPEN_QUICK_CAPTURE_EVENT, handler)
  }, [])

  // Header overflow menu: close on outside click or Escape, move focus into
  // the menu on open, restore it to the ••• trigger on close.
  useEffect(() => {
    if (!overflowOpen) return
    const onDown = (e: MouseEvent) => {
      if (overflowRef.current && !overflowRef.current.contains(e.target as Node)) setOverflowOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setOverflowOpen(false)
      }
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKeyDown)
    overflowMenuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
    const trigger = overflowTriggerRef.current
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKeyDown)
      trigger?.focus()
    }
  }, [overflowOpen])

  // The trip's own date; re-renders only when it changes, so the header and stage move on at midnight.
  const today = useTripToday(trip)
  const countdown = trip ? getCountdown(trip.start_date, trip.end_date, today) : null
  const setOffText =
    trip && countdown && daysUntil(trip.start_date, today) > 0
      ? setOffLine(earliestOwnTravelDate(timelineData ?? [], user?.id), trip.start_date, today)
      : null
  const effectiveStage = useMemo(() => (trip ? effectiveTripStage(trip, today) : 'gathering_interest'), [trip, today])

  if (loading) {
    return (
      <div className="min-h-screen bg-[var(--surface-page)] flex items-center justify-center">
        <Spinner size="lg" />
      </div>
    )
  }

  // A failed load (offline, a hiccup) is not the same as "no such trip": LoadFailure says which, and offers Retry only where it can help.
  if (!trip) {
    return <LoadFailure error={tripError ? tripErrorValue : null} onRetry={() => void refetchTrip()} onBack={leaveTrip} />
  }

  const openQuickCapture = () => {
    if (write.moneyLocked) {
      showToast({ type: 'info', message: write.moneyLocked === 'frozen' ? FROZEN_REFUSAL : ARCHIVED_REFUSAL })
      return
    }
    setQuickCaptureOpenCount((c) => c + 1)
    setQuickCaptureOpen(true)
  }

  // -------------------------------------------------------------------------
  // The contextual sixth nav slot (UX redesign 5.1). One rule, one action per
  // space: "Add" on Plan, "＋ Add expense" on Money, "Invite" on People
  // (organisers only), "Your to-dos" on Today when there are any. Otherwise
  // the slot is simply absent.
  // -------------------------------------------------------------------------
  const goToTodos = () => {
    goSpace('today')
    setTodosScrollNonce((n) => n + 1)
  }

  const fabForSpace = (): { icon: string; label: string; onClick: () => void } | null => {
    switch (activeSpace) {
      case 'plan':
        // Organizers add anything; participants only suggest ideas (server-checked RPC); everyone else gets no Add entry.
        return !canAdd
          ? null
          : {
              icon: '➕',
              label: 'Add',
              onClick: () => {
                setAddToPlanAsQuestion(false)
                setAddToPlanOpen(true)
              },
            }
      case 'money':
        return write.moneyLocked ? null : { icon: ADD_EXPENSE_NAV_ICON, label: ADD_EXPENSE_LABEL, onClick: openQuickCapture }
      case 'people':
        return isOrganizer ? { icon: '✉️', label: 'Invite', onClick: () => setAddParticipantModalOpen(true) } : null
      case 'today':
      default:
        // No action on Today: the to-dos are one tap away in the header, and the middle slot stays an empty placeholder.
        return null
    }
  }
  const fab = archived ? null : fabForSpace()
  const lifecycleEntries = lifecycleMenu({
    archived,
    finished: isTripFinished(trip),
    hidden: isHiddenByMe(myParticipant),
    role: myParticipant?.role,
    isSiteAdmin,
    isCreator: !!user && trip.created_by === user.id,
  })
  const toggleHidden = async () => {
    const hidden = !isHiddenByMe(myParticipant)
    try {
      await setHidden.mutateAsync({ tripId: trip.id, hidden })
      showToast({ type: 'success', message: hidden ? 'Hidden from your list' : 'Back in your list' })
    } catch (err) {
      showToast({ type: 'error', message: friendlyMessage(err) })
    }
  }

  const toShellTab = (id: SpaceId): AppShellTabItem => ({
    key: id,
    label: SPACE_META[id].label,
    icon: (
      <span className="text-lg leading-none" aria-hidden="true">
        {SPACE_META[id].icon}
      </span>
    ),
    isActive: activeSpace === id,
    onClick: () => goSpace(id),
  })

  const shellTabs: AppShellTabItem[] = SPACE_IDS.map(toShellTab)
  // Desktop sidebar: the four spaces + Console for organizers (a launched
  // sheet, not a space — isActive is never true for it).
  const sidebarTabs: AppShellTabItem[] = [
    ...shellTabs,
    ...(isOrganizer
      ? [
          {
            key: 'console',
            label: 'Organiser tools',
            icon: (
              <span className="text-lg leading-none" aria-hidden="true">
                🎛️
              </span>
            ),
            isActive: false,
            onClick: () => setConsoleOpen(true),
          } satisfies AppShellTabItem,
        ]
      : []),
  ]

  const chatContext = activeSpace === 'money' ? (moneyInitialScreen.screen ?? 'expenses') : activeSpace

  return (
    // --header-h is set here, not on :root: sheets are portals outside this element, so their sticky rows keep sticking to the sheet's own top.
    <div data-trip-accent style={{ ...getTripAccentStyle(trip.id), '--header-h': `${headerHeight}px` } as CSSProperties} className="min-h-screen bg-[var(--surface-page)]">
      <AppShell
        tabs={shellTabs}
        sidebarTabs={sidebarTabs}
        onQuickAdd={fab?.onClick}
        quickAddIcon={fab ? <span className="text-xl leading-none" aria-hidden="true">{fab.icon}</span> : undefined}
        quickAddLabel={fab?.label}
        sidebarHeader={
          <button
            type="button"
            onClick={leaveTrip}
            className="flex items-center gap-2 min-h-11 text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
            Back to your trips
          </button>
        }
      >
        {/* Header (no wrapper element, so the sticky row below can stick for the whole page). The title row is the only sticky part (title, to-dos, Ask, menu); the place, dates and stage scroll
            away under it, so on a phone the trip is not buried under a tall header. */}
        <>
          <div
            ref={headerRef}
            data-trip-header
            className={`sticky top-0 z-sticky bg-[var(--surface-raised)] border-b border-[var(--border-subtle)] transition-shadow ${scrolled ? 'shadow-sm' : ''}`}
          >
            <div className="max-w-6xl mx-auto px-2 sm:px-4 py-1.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1 min-w-0 flex-1">
                <button
                  type="button"
                  onClick={leaveTrip}
                  className="inline-flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-[var(--radius-md)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors md:hidden"
                  aria-label="Back to your trips"
                >
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                  </svg>
                </button>
                <h1 className="text-lg sm:text-2xl font-bold text-[var(--text-primary)] truncate md:pl-2">{trip.name}</h1>
              </div>
              <div className="flex gap-1 flex-shrink-0 items-center">
                {/* One to-do count on every space; hidden at 0, red if overdue. */}
                {todoCount !== undefined && todoCount > 0 && (
                  <TodoPill count={todoCount} hasOverdue={todosOverdue} onClick={goToTodos} />
                )}
                {/* Ask AI — header entry point, all screens */}
                {chatOn && !archived && (
                  <button
                    type="button"
                    onClick={() => setChatOpen(true)}
                    className="inline-flex items-center gap-1.5 min-h-11 px-3 text-sm font-medium text-[var(--text-accent)] hover:bg-[var(--surface-accent-soft)] rounded-[var(--radius-md)] transition-colors"
                    aria-label="Ask the assistant"
                  >
                    <span aria-hidden="true">{chatEntryConfig.icon}</span>
                    <span>{chatEntryConfig.label}</span>
                  </button>
                )}
                <div className="relative" ref={overflowRef}>
                  <Button
                    ref={overflowTriggerRef}
                    variant="secondary"
                    size="sm"
                    onClick={() => setOverflowOpen((v) => !v)}
                    aria-haspopup="menu"
                    aria-expanded={overflowOpen}
                    aria-label="Trip menu"
                  >
                    <span aria-hidden="true">•••</span>
                  </Button>
                  {overflowOpen && (
                    <div
                      ref={overflowMenuRef}
                      role="menu"
                      aria-label="Trip menu"
                      className="absolute right-0 mt-1 w-52 rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-raised)] shadow-lg py-1"
                    >
                      {isOrganizer && (
                        <>
                          <MenuItem
                            icon="🎛️"
                            label="Organiser tools"
                            onClick={() => {
                              setOverflowOpen(false)
                              setConsoleOpen(true)
                            }}
                          />
                          <MenuItem
                            icon="✏️"
                            label="Edit trip"
                            onClick={() => {
                              setOverflowOpen(false)
                              setEditModalOpen(true)
                            }}
                          />
                          {chatAvailability?.canManage && (
                            <MenuItem
                              icon="✨"
                              label="Assistant settings"
                              onClick={() => {
                                setOverflowOpen(false)
                                setAssistantSettingsOpen(true)
                              }}
                            />
                          )}
                          {trip.status === 'trip_completed' && (
                            <MenuItem
                              icon="🎉"
                              label="Recap"
                              onClick={() => {
                                setOverflowOpen(false)
                                setRecapOpen(true)
                              }}
                            />
                          )}
                          <div role="separator" className="my-1 border-t border-[var(--border-subtle)]" />
                        </>
                      )}
                      {lifecycleEntries.map((entry) => (
                        <MenuItem
                          key={entry.key}
                          icon={entry.icon}
                          label={entry.label}
                          onClick={() => {
                            setOverflowOpen(false)
                            if (entry.key === 'hide') void toggleHidden()
                            else setLifecycleSheet(entry.key)
                          }}
                        />
                      ))}
                      {lifecycleEntries.length > 0 && <div role="separator" className="my-1 border-t border-[var(--border-subtle)]" />}
                      <MenuItem
                        icon="📅"
                        label="Add to your calendar"
                        onClick={() => {
                          setOverflowOpen(false)
                          setCalendarOpen(true)
                        }}
                      />
                      <MenuItem
                        icon="👤"
                        label="Profile"
                        onClick={() => {
                          setOverflowOpen(false)
                          setProfileOpen(true)
                        }}
                      />
                      <MenuItem
                        icon="↩️"
                        label="Sign out"
                        onClick={() => {
                          setOverflowOpen(false)
                          setSignOutConfirmOpen(true)
                        }}
                      />
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="bg-[var(--surface-raised)]/90 border-b border-[var(--border-subtle)]">
            <div className="max-w-6xl mx-auto px-4 py-3">
              {/* Trip Details Row */}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-[var(--text-secondary)] mb-3">
                <span className="flex items-center gap-1">
                  <span className="text-base" aria-hidden="true">📍</span>
                  {trip.location}
                </span>
                <span className="flex items-center gap-1">
                  <span className="text-base" aria-hidden="true">📅</span>
                  {formatDateRange(trip.start_date, trip.end_date)}
                </span>
                {countdown && (
                  <span className="flex items-center gap-1 text-[var(--text-accent)] font-medium">{countdown}</span>
                )}
                {setOffText && (
                  <span className="flex items-center gap-1 text-[var(--text-accent)]">{setOffText}</span>
                )}
              </div>

              {/* Stage rail — driven by the EFFECTIVE stage (date-upgraded). */}
              <div className="flex items-center gap-3">
                <StageRail status={effectiveStage} compact />
                <span className="text-xs font-medium text-[var(--text-muted)] whitespace-nowrap">
                  {getTripStatusLabel(effectiveStage)}
                </span>
              </div>
            </div>
          </div>
        </>

        {archived && (
          <div role="status" className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-[var(--border-warn-soft)] bg-[var(--surface-warn-soft)] px-4 py-2 text-center text-sm text-[var(--text-warn-on-soft)]">
            <span>{ARCHIVED_BANNER}</span>
            {write.canUnarchive && (
              <Button variant="secondary" size="sm" className="min-h-11" onClick={() => setLifecycleSheet('archive')}>
                Unarchive
              </Button>
            )}
          </div>
        )}

        {/* Space content — one error boundary per space. `position:relative`
            makes this the bounded content scroll container (UX_REDESIGN
            "Systemic layering" §2): in-content sticky elements cap at z-30,
            always under the z-sticky chrome above. */}
        <div className="relative max-w-6xl mx-auto px-4 py-6">
          {activeSpace === 'today' && (
            <ErrorBoundary label="Today">
              <todayTabConfig.Component
                trip={trip}
                effectiveStage={effectiveStage}
                isOrganizer={isOrganizer}
                onNavigate={(spaceId) => goSpace(LEGACY_TAB_TO_SPACE[spaceId] ?? 'today')}
                onOpenConsole={() => setConsoleOpen(true)}
                onOpenRecap={() => setRecapOpen(true)}
                onQuickCapture={openQuickCapture}
                onOpenActions={(segment) => {
                  setActionsHighlightId(undefined)
                  setActionsInitialSegment(segment ?? 'actions')
                  setActionsOpen(true)
                }}
              />
            </ErrorBoundary>
          )}
          {activeSpace === 'plan' && (
            <ErrorBoundary label="Plan">
              <planTabConfig.Component trip={trip} focus={planFocus} onNavigate={(tabId) => goSpace(LEGACY_TAB_TO_SPACE[tabId] ?? 'plan')} />
            </ErrorBoundary>
          )}
          {activeSpace === 'money' && (
            <ErrorBoundary label="Money">
              <MoneySpace
                key={moneyInitialScreen.nonce}
                trip={trip}
                initialScreen={moneyInitialScreen.screen}
                initialConfirmId={moneyConfirm.id}
              />
            </ErrorBoundary>
          )}
          {activeSpace === 'people' && (
            <ErrorBoundary label="People">
              <peopleTabConfig.Component tripId={trip.id} onOpenTravel={() => setTravelDetailsOpen(true)} />
            </ErrorBoundary>
          )}
        </div>
      </AppShell>

      <TripLifecycleSheets
        open={lifecycleSheet}
        setOpen={setLifecycleSheet}
        tripId={trip.id}
        tripName={trip.name}
        archived={archived}
        baseCurrency={trip.base_currency || 'GBP'}
        userId={user?.id}
        participants={participants}
        frozen={!!trip.settlement_snapshot}
        onGone={() => navigate('/', { replace: true })}
      />

      {/* Ask AI sheet — header button opens this; lazy-mounted on first open.
          Matches the recap panel's Skeleton fallback below rather than a
          blank flash. (LazyChatSheet also wraps its lazy chunk in its own
          inner Suspense — see features/chat/index.tsx — so this outer one is
          a belt-and-suspenders fallback for the boundary closest to the
          mount site.) */}
      {assistantSettingsOpen && (
        <SheetKeyScope sheetKey="assistant">
          <AssistantTripSettings tripId={trip.id} isOpen={assistantSettingsOpen} onClose={() => setAssistantSettingsOpen(false)} />
        </SheetKeyScope>
      )}

      {chatOpen && (
        <Suspense fallback={<Skeleton variant="card" height={420} />}>
          <SheetKeyScope sheetKey="ask">
            <LazyChatSheet
              trip={trip}
              isOpen={chatOpen}
              onClose={() => setChatOpen(false)}
              context={chatContext}
              onOpenLink={(param) => {
                // A link card from the assistant: the same routing an emailed ?open= link gets.
                const target = resolveOpenParam(param)
                if (target) {
                  openFromAddress.current = false
                  setPendingOpen(target)
                }
              }}
            />
          </SheetKeyScope>
        </Suspense>
      )}

      {/* Organizer Console — a full-screen sheet now, launched from Today's
          blockers strip, the header overflow and the desktop sidebar. */}
      {isOrganizer && consoleOpen && (
        <Modal isOpen={consoleOpen} onClose={() => setConsoleOpen(false)} size="xl" title="Organiser tools" historyKey="console">
          <ErrorBoundary label="Organiser tools">
            <OrganizerConsole tripId={trip.id} initialView="waiting" />
          </ErrorBoundary>
        </Modal>
      )}

      {/* Recap — entry card lives on Today (completed); component stays reachable here. */}
      {recapOpen && (
        <Modal isOpen={recapOpen} onClose={() => setRecapOpen(false)} size="xl" title="Trip recap" historyKey="recap">
          <ErrorBoundary label="Recap">
            <Suspense fallback={<Skeleton variant="card" height={420} />}>
              <retroConfig.Component tripId={trip.id} />
            </Suspense>
          </ErrorBoundary>
        </Modal>
      )}

      {/* Actions sheet — trip to-dos + the packing/bring list, launched from
          Today's Your to-dos card. */}
      {actionsOpen && (
        <SheetKeyScope sheetKey="todos">
          <ActionsSheet isOpen={actionsOpen} onClose={() => setActionsOpen(false)} tripId={trip.id} isOrganizer={isOrganizer} initialSegment={actionsInitialSegment} highlightId={actionsHighlightId} />
        </SheetKeyScope>
      )}

      {/* ?open=question:<id> / answer-all: the focused answer flow, mounted here so
          a to-do link lands on the exact question without going through the
          Plan lens first. Unmounts on close so it restarts at question 1. */}
      {answerSectionIds && (
        <SheetKeyScope sheetKey="answer">
          <AnswerFlow
            isOpen
            onClose={() => setAnswerSectionIds(null)}
            trip={trip}
            sections={(sectionsData ?? []).filter((sec) => answerSectionIds.includes(sec.id))}
          />
        </SheetKeyScope>
      )}

      {/* ?open=decide:<id> / book:<optionId>: the Manage sheet for that question, opened
          straight into the Decide / Mark booked step (home view if the step no longer applies). */}
      {manageRequest && isOrganizer && (
        <SheetKeyScope sheetKey="manage">
          <QuestionManageSheet
            isOpen
            onClose={() => setManageRequest(null)}
            tripId={trip.id}
            sectionId={manageRequest.sectionId}
            initialChild={manageRequest.mode === 'decide' ? 'decide' : 'booking'}
            initialOptionId={manageRequest.optionId}
          />
        </SheetKeyScope>
      )}

      {/* ?open=payment:<id> for a payment the viewer still has to make. */}
      {markPaidSettlementId && (
        <SheetKeyScope sheetKey="mark-paid">
          <MarkPaidSheet
            isOpen
            onClose={() => setMarkPaidSettlementId(null)}
            settlement={settlementsData?.find((st) => st.id === markPaidSettlementId) ?? null}
            tripId={trip.id}
            toName={nameOf(participants, settlementsData?.find((st) => st.id === markPaidSettlementId)?.to_user_id)}
          />
        </SheetKeyScope>
      )}

      {/* FAB targets */}
      {canAdd && (
        <SheetKeyScope sheetKey="add">
          <AddToPlanSheet isOpen={addToPlanOpen} onClose={() => setAddToPlanOpen(false)} trip={trip} defaultIsVote={addToPlanAsQuestion} />
        </SheetKeyScope>
      )}

      {myParticipant && (
        <SheetKeyScope sheetKey="rsvp">
          <StatusModal
            isOpen={rsvpOpen}
            onClose={() => setRsvpOpen(false)}
            tripId={trip.id}
            participant={myParticipant}
            participants={participants}
            capacityLimit={trip.capacity_limit}
            confirmedCount={participants.filter((p) => p.confirmation_status === 'confirmed').length}
          />
        </SheetKeyScope>
      )}

      <SheetKeyScope sheetKey="travel">
        <TravelDetailsSheet isOpen={travelDetailsOpen} onClose={() => setTravelDetailsOpen(false)} tripId={trip.id} />
      </SheetKeyScope>

      {/* Add expense sheet (scan a receipt or enter it yourself), remounted with a fresh
          key on every open per the feature's contract. */}
      {quickCaptureOpen && (
        <SheetKeyScope sheetKey="add-expense">
          <QuickCaptureSheet
            key={quickCaptureOpenCount}
            isOpen={quickCaptureOpen}
            onClose={() => setQuickCaptureOpen(false)}
            trip={trip}
            participants={participants}
            allExpenses={expensesData?.expenses ?? []}
          />
        </SheetKeyScope>
      )}

      {/* Admin/organizer modals */}
      <SheetKeyScope sheetKey="edit">
        <CreateTripWizard isOpen={editModalOpen} onClose={() => setEditModalOpen(false)} onSuccess={refetchTripData} editTrip={trip} />
      </SheetKeyScope>
      <SheetKeyScope sheetKey="invite">
        <AddParticipantModal
          isOpen={addParticipantModalOpen}
          onClose={() => setAddParticipantModalOpen(false)}
          tripId={trip.id}
          existingParticipantIds={participants.map((p) => p.user_id)}
          onSuccess={refetchTripData}
        />
      </SheetKeyScope>

      {/* Profile and sign out, reachable from inside a trip. */}
      <CalendarLinkSheet readOnly={archived} tripId={trip.id} isOpen={calendarOpen} onClose={() => setCalendarOpen(false)} />
      {currentUserRow && (
        <ProfileModal
          isOpen={profileOpen}
          onClose={() => setProfileOpen(false)}
          user={currentUserRow}
          onUpdate={() => queryClient.invalidateQueries({ queryKey: queryKeys.currentUser(user?.id) })}
        />
      )}
      <Modal isOpen={signOutConfirmOpen} onClose={() => setSignOutConfirmOpen(false)} size="sm" title="Sign out?">
        <div className="space-y-4">
          <p className="text-sm text-[var(--text-secondary)]">You'll need to sign in again to get back to your trips.</p>
          <div className="flex justify-end gap-3">
            <Button variant="ghost" onClick={() => setSignOutConfirmOpen(false)} disabled={signingOut}>
              Cancel
            </Button>
            <Button
              variant="danger"
              isLoading={signingOut}
              onClick={async () => {
                setSigningOut(true)
                const { error } = await signOutAndLeave()
                if (error) {
                  setSigningOut(false)
                  showToast({ type: 'error', message: "Couldn't sign you out", description: 'Check your connection and try again.' })
                }
              }}
            >
              Sign out
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}

function MenuItem({ icon, label, onClick }: { icon: string; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      role="menuitem"
      className="flex w-full min-h-11 items-center gap-2 px-3 text-left text-sm text-[var(--text-primary)] hover:bg-[var(--surface-sunken)]"
      onClick={onClick}
    >
      <span aria-hidden="true">{icon}</span>
      {label}
    </button>
  )
}

function nameOf(participants: ParticipantWithUser[], userId: string | undefined): string {
  const p = participants.find((x) => x.user_id === userId)
  return p?.user.full_name?.split(' ')[0] || 'them'
}

// Countdown to trip (date-aware: quiet once the trip is over)
function getCountdown(startDate: string, endDate: string, today: string): string | null {
  const diffDays = daysUntil(startDate, today)

  if (diffDays < 0 && daysUntil(endDate, today) < 0) {
    return null // the stage label next to the rail already says "Finished"
  } else if (diffDays < 0) {
    return 'Trip in progress'
  } else if (diffDays === 0) {
    return 'Trip starts today'
  } else if (diffDays === 1) {
    return 'Trip starts tomorrow'
  } else {
    return `${diffDays} days until trip`
  }
}
