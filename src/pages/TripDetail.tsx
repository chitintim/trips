import { loadView } from '../lib/queries/loadView'
import { friendlyMessage } from '../lib/errors/friendlyError'
import { useTripToday } from '../lib/time'
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useParams, useNavigate, useLocation, useSearchParams } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { useTripPermissions } from '../hooks/useTripPermissions'
import { rememberTripArrival, stepsBackToLeave, currentHistoryIndex } from './tripNavigation'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { Banner, Button, Icon, IconButton, Skeleton, Modal, useToast, type IconName } from '../components/ui'
import { SheetKeyScope, sheetHistoryDepth } from '../components/ui/Modal'
import { CalendarLinkSheetLater } from '../features/calendar/CalendarLinkLater'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { LoadFailure } from '../components/LoadFailure'
import { AppShell, TripHeader, TripMenu } from '../components/layout'
import type { AppShellTabItem, TripMenuEntry } from '../components/layout'
import { useTrip, useParticipants, useCurrentUserRow, type ParticipantWithUser } from '../lib/queries/useTrip'
import { useTripRealtime } from '../lib/queries/useTripRealtime'
import { useTodos } from '../lib/queries/useTodos'
import { useSections } from '../lib/queries/usePlanning'
import { useTimeline } from '../lib/queries/useTimeline'
import { answerTodoList } from '../lib/todos/computeTodos'
import { isTripFinished, isOwnChoice } from '../lib/answers/answers'
import { useExpenses } from '../lib/queries/useExpenses'
import { useSettlements } from '../lib/queries/useSettlements'
import type { PayGate } from '../lib/money/payGate'
import { usePayGate } from '../lib/queries/useHeld'
import { useQueryClient } from '@tanstack/react-query'
import { queryKeys } from '../lib/queries/queryKeys'
import { effectiveTripStage } from '../lib/tripStage'
import { useElementHeight, useWindowHeight } from '../lib/useElementHeight'
import { stuckHeader } from '../lib/stickiness'
import {
  planDeepLink,
  planPaymentLink,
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
  NEEDS_SIGNAL_TOAST,
} from './tripDeepLinks'
import { useSearchShortcut } from '../features/search/useSearchShortcut'
import { showNotes } from '../features/search/showNotes'
import type { SearchResult } from '../features/search/searchTrip'
import { expensePath } from '../lib/share/tripLinks'
import { useSavedCopyAt, savedCopyAt } from '../lib/offline/savedCopy'
import { useOnline } from '../lib/useOnline'
import { tripDetailSubline } from './tripDetailSubline'

import { todayTabConfig } from '../features/today'
import { useAddIntents } from '../features/plan/lib/useAddToPlanSave'
import type { AddIntent, PlanFocus } from '../features/plan'
import { StatusModalLater } from '../features/people/components/StatusModalLater'
import { preloadWhenIdle } from '../components/ui/preloadWhenIdle'
import { LATER } from './TripDetailPreload'
import {
  PlanTab, MoneySpace, PeopleTab, OrganizerConsole, AddToPlanSheet, ActionsSheet, AnswerFlow,
  QuestionManageSheet, MarkPaidSheet, SearchSheet, TravelDetailsSheet, ConfirmationSettingsSheet, AssistantTripSettings, CreateTripWizard,
  AddParticipantModal, ProfileModal,
} from './TripDetailLater'
// Part of the page: an expense or a to-do can be started the moment signal goes, and each is small.
import { QuickCaptureSheet } from '../features/expenses/quick-capture/QuickCaptureSheet'
import { NewTodoSheet } from '../features/actions/components/NewTodoSheet'
import { OPEN_QUICK_CAPTURE_EVENT } from '../features/timeline'
import type { ConsoleView } from '../features/organizer/components/OrganizerConsole'
import { NoteComposer } from '../features/notes'
import { AddSheet } from '../features/add/AddSheet'
import { addSheetItems, type AddSheetKey } from '../features/add/lib/addSheetItems'
import { retroConfig } from '../features/retrospective'
import { LazyChatSheet } from '../features/chat'
import { useChatAvailability } from '../features/chat/lib/useChatSettings'
import { TripLifecycleSheets, lifecycleMenu, tripWriteState, ARCHIVED_BANNER, ARCHIVED_REFUSAL, FROZEN_REFUSAL, isHiddenByMe, useSetTripHidden, type LifecycleSheet } from '../features/trip-lifecycle'
import { useTripGone } from '../features/trip-lifecycle/lib/tripGone'

/**
 * Four spaces only (Today, Plan, Money, People) and one Add slot that means the same everywhere (features/add).
 * The phone's bottom bar holds those five; the desktop sidebar adds Organiser tools. Organiser tools, Recap and Ask
 * are sheets, not tabs.
 */
const SPACE_IDS: SpaceId[] = ['today', 'plan', 'money', 'people']

const SPACE_META: Record<SpaceId, { label: string; icon: IconName }> = {
  today: { label: todayTabConfig.label, icon: 'today' },
  plan: { label: 'Plan', icon: 'plan' },
  money: { label: 'Money', icon: 'money' },
  people: { label: 'People', icon: 'people' },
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

const CONSOLE_VIEWS: readonly ConsoleView[] = ['waiting', 'bookings', 'activity', 'emails']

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
  const tripGone = useTripGone()

  const { data: trip = null, isLoading: tripLoading, error: tripError, refetch: refetchTrip } = useTrip(tripId)
  const { data: currentUserRow } = useCurrentUserRow(user?.id)
  const participantsQuery = useParticipants(tripId)
  const { data: participants = [] } = participantsQuery
  // A read that has failed once is not "loading" again while it is retried: the page under it would be taken down and put up for ever.
  const peopleFailed = participantsQuery.data === undefined && (loadView(participantsQuery) === 'failed' || participantsQuery.errorUpdatedAt > 0)
  const participantsLoading = participantsQuery.isLoading && !peopleFailed
  const { data: expensesData } = useExpenses(tripId)
  // Same cache the to-dos snapshot reads, so a just-created settlement is found.
  const { data: settlementsData } = useSettlements(tripId)
  // A payment's link asks for nothing while the gate cannot tell. (Kept until its answer changes, not rebuilt on every render.)
  const answer = usePayGate(tripId, user?.id)
  const answerKey = JSON.stringify([answer.kind, answer.kind === 'pay' ? answer.rows : null])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const gate = useMemo<PayGate>(() => answer, [answerKey])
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
  // One to-do engine for the whole screen: the Today tab's count and the
  // ?open= router read this, so they can never disagree with Today.
  const todosState = useTodos(tripId)
  const { allTodos, count: todoCount, hasOverdue: todosOverdue, isLoading: todosLoading, snapshot } = todosState
  const todosFailed = loadView({ ...todosState, data: snapshot ?? undefined }) === 'failed'
  const { showToast } = useToast()
  const { data: sectionsData } = useSections(tripId)
  const { data: timelineData } = useTimeline(tripId)
  // ?open= target parsed from the URL, waiting for the trip's data to load
  // before it is routed (a stale-id check against half-loaded data would
  // wrongly fail soft).
  const [pendingOpen, setPendingOpen] = useState<OpenTarget | null>(null)
  const [answerSectionIds, setAnswerSectionIds] = useState<string[] | null>(null)
  const [markPaidSettlementId, setMarkPaidSettlementId] = useState<string | null>(null)
  // A payment's link is kept while it is not known whether this person may be asked to pay; they wait on Money.
  const waitingOnMoney = useRef<'no' | 'going' | 'there'>('no')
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
  // What may go on the plan (organisers: everything; members who are coming: their own plans and ideas).
  const { intents: addIntents, isMember } = useAddIntents(trip)
  const canAddToPlan = addIntents.length > 0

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
  const [consoleView, setConsoleView] = useState<ConsoleView>('waiting')
  const [menuOpen, setMenuOpen] = useState(false)
  const [replyTrackingOpen, setReplyTrackingOpen] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const [newTodoOpen, setNewTodoOpen] = useState(false)
  const [noteOpen, setNoteOpen] = useState(false)
  // The note sheet's field takes focus before the sheet notes who opened it, so closing it would land on the page: give it back to Add.
  const noteWasOpen = useRef(false)
  useEffect(() => {
    if (noteOpen) {
      noteWasOpen.current = true
      return
    }
    if (!noteWasOpen.current) return
    noteWasOpen.current = false
    const add = [...document.querySelectorAll<HTMLElement>('[data-add]')].find((el) => el.getClientRects().length > 0)
    add?.focus({ preventScroll: true })
  }, [noteOpen])
  const [profileOpen, setProfileOpen] = useState(false)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [headerRef, headerHeight] = useElementHeight()
  // Large text can make the header a large part of the window: past a quarter it scrolls away, and nothing sticks under it.
  const headerSticks = stuckHeader(headerHeight, useWindowHeight()) > 0 || headerHeight === 0
  // The same height for the document, which is what scrolls, so that nothing is scrolled to under the header (index.css). Not `--header-h`: sheets would inherit that.
  useEffect(() => {
    const root = document.documentElement.style
    root.setProperty('--scroll-header-h', `${headerSticks ? headerHeight : 0}px`)
    return () => void root.removeProperty('--scroll-header-h')
  }, [headerSticks, headerHeight])
  const savedAt = useSavedCopyAt()
  const online = useOnline()
  const [searchOpen, setSearchOpen] = useState(false)
  const openSearch = useCallback(() => setSearchOpen(true), [])
  useSearchShortcut(openSearch)
  // A note found by search: Today's notes, brought into view (counted, so the same one can be asked for twice).
  const [notesNonce, setNotesNonce] = useState(0)
  useEffect(() => {
    if (notesNonce > 0) return showNotes()
  }, [notesNonce])
  const [rsvpOpen, setRsvpOpen] = useState(false)
  const [travelDetailsOpen, setTravelDetailsOpen] = useState(false)
  const [addToPlanOpen, setAddToPlanOpen] = useState(false)
  // Organiser setup "Ask the group your first question" opens the sheet in vote mode.
  const [addToPlanAsQuestion, setAddToPlanAsQuestion] = useState(false)
  // Picked in the Add sheet: the form opens on that kind.
  const [addToPlanIntent, setAddToPlanIntent] = useState<AddIntent | undefined>(undefined)
  const [quickCaptureOpenCount, setQuickCaptureOpenCount] = useState(0)
  const [quickCaptureOpen, setQuickCaptureOpen] = useState(false)
  const refetchTripData = () => {
    if (!tripId) return
    queryClient.invalidateQueries({ queryKey: queryKeys.tripDetail(tripId) })
    queryClient.invalidateQueries({ queryKey: queryKeys.participants(tripId) })
  }

  // `?profile=emails` opens Profile, which reads the same word to go straight to the email choices.
  const profileParam = searchParams.get('profile')
  useEffect(() => {
    if (profileParam) setProfileOpen(true)
  }, [profileParam])
  const closeProfile = () => {
    setProfileOpen(false)
    if (!profileParam) return
    const rest = new URLSearchParams(searchParams)
    rest.delete('profile')
    navigate({ pathname: location.pathname, search: rest.toString() }, { replace: true })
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
      answerSectionIds: answerTodoList(allTodos).map((t) => t.entityId),
      actionIds: new Set(snapshot.actions.map((a) => a.id)),
      checklistIds: new Set(snapshot.checklists.map((c) => c.id)),
      settlements: snapshot.settlements,
      gate,
      expenses: (expensesData?.expenses ?? []).map((e) => ({ id: e.id, claimCode: e.allocation_link?.code ?? null, paidBy: e.paid_by })),
      itemIds,
      options,
      ownChoiceSectionIds,
      chatEnabled: chatOn,
    }
  }, [trip, snapshot, gate, timelineData, user, isOrganizer, myParticipant, participants, allTodos, expensesData, chatOn])

  const applyDeepLinkPlan = (plan: DeepLinkPlan) => {
    // A link to a form that writes must not open it on an archived trip: say why instead.
    if (write.readOnly && plan.open && WRITE_SHEETS.has(plan.open.sheet)) {
      goSpace(plan.space, { replace: openFromAddress.current })
      showToast({ type: 'info', message: ARCHIVED_REFUSAL })
      return
    }
    // `?open=ask` opens the assistant over the current space instead of switching to Today.
    // A link that lands from the address replaces the entry; a link tapped inside the app (an assistant card) is a step you can Back out of.
    if (plan.open?.sheet === 'expense') {
      if (tripId) navigate(expensePath(tripId, plan.open.id), { replace: openFromAddress.current })
      return
    }
    if (plan.open?.sheet === 'emails') {
      if (tripId) navigate(`${spacePath(tripId, 'today')}?profile=emails`, { replace: openFromAddress.current })
      return
    }
    if (plan.open?.sheet !== 'ask') goSpace(plan.space, { replace: openFromAddress.current })
    if (plan.hash && trip) navigate({ pathname: spacePath(trip.id, plan.space), hash: plan.hash }, { replace: true })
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
        navigate(`/claim/${encodeURIComponent(sheet.code)}${sheet.assign ? '?assign=1' : ''}`) // copy-ok: an address
        break
      case 'add-participant':
        setAddParticipantModalOpen(true)
        break
      case 'add-to-plan':
        // Participants cannot save to the plan, so the link opens nothing for them.
        if (!isOrganizer) break
        setAddToPlanAsQuestion(sheet.asQuestion === true)
        setAddToPlanIntent(undefined)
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
    if (pendingOpen?.kind !== 'payment') waitingOnMoney.current = 'no'
    if (!pendingOpen || !trip) return
    let plan: DeepLinkPlan
    if (pendingOpen.kind === 'payment') {
      // A payment's link waits only for what says whether money may be asked for.
      plan = planPaymentLink(pendingOpen.id, { userId: user?.id ?? null, settlements: settlementsData, gate })
      if (plan.open?.sheet === 'payment-wait') {
        // Money says that it is waiting, or that it could not load and offers to try again. Somebody who goes elsewhere has dropped the link.
        if (waitingOnMoney.current === 'no') {
          waitingOnMoney.current = 'going'
          goSpace('money', { replace: openFromAddress.current })
        } else if (activeSpace === 'money') waitingOnMoney.current = 'there'
        else if (waitingOnMoney.current === 'there') {
          waitingOnMoney.current = 'no'
          setPendingOpen(null)
        }
        return
      }
      waitingOnMoney.current = 'no'
    } else {
      if (!deepLinkContext || todosLoading) return
      // ?open=ask waits for the assistant's availability (off => opens nothing; error/missing => opens).
      if (deepLinkMustWait(pendingOpen, { chatLoading })) return
      plan = planDeepLink(pendingOpen, deepLinkContext)
    }
    // A saved copy cannot say that something is gone: wait for fresh data, and without signal say what is needed.
    if (savedAt !== null && (plan.toast || plan.missing)) {
      if (online) return
      setPendingOpen(null)
      goSpace(plan.space, { replace: openFromAddress.current })
      showToast({ type: 'info', message: NEEDS_SIGNAL_TOAST })
      return
    }
    setPendingOpen(null)
    applyDeepLinkPlan(plan)
    // applyDeepLinkPlan only calls state setters, navigate and showToast.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingOpen, trip, settlementsData, gate, activeSpace, deepLinkContext, todosLoading, chatLoading, savedAt, online])

  // The link must never fail silently: if the data errors or never finishes
  // loading (the router above waits for ALL of it), land on Today with a toast.
  useEffect(() => {
    // a payment's link waits on Money, which says for itself what could not be read: it is never "no longer available" for that
    if (!pendingOpen || pendingOpen.kind === 'payment') return
    const fallback = () => {
      setPendingOpen(null)
      const plan = fallbackDeepLinkPlan(pendingOpen)
      const noSignal = savedCopyAt() !== null || !navigator.onLine
      applyDeepLinkPlan(noSignal && plan.toast ? { ...plan, toast: NEEDS_SIGNAL_TOAST } : plan)
    }
    if (todosFailed) {
      fallback()
      return
    }
    const timer = setTimeout(fallback, DEEP_LINK_DATA_TIMEOUT_MS)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingOpen, todosFailed])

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
        el.style.scrollMarginTop = '8px'
        const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
        el.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' })
        // Brief highlight so the link gives feedback even when already in view or empty.
        const prev = {
          shadow: el.style.boxShadow,
          transition: el.style.transition,
        }
        el.style.transition = 'box-shadow 300ms ease'
        el.style.boxShadow = '0 0 0 3px var(--action)'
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

  // Once the trip is on screen, the code of the other tabs and then of the sheets.
  const drawn = !loading && !!trip
  useEffect(() => {
    if (drawn) return preloadWhenIdle(LATER)
  }, [drawn])

  // The trip's own date; re-renders only when it changes, so the stage moves on at midnight.
  const today = useTripToday(trip)
  const effectiveStage = useMemo(() => (trip ? effectiveTripStage(trip, today) : 'gathering_interest'), [trip, today])

  if (loading) {
    return (
      <div className="min-h-screen bg-[var(--surface-page)]">
        <div className="border-b border-[var(--border-subtle)] bg-[var(--surface-bar)] pt-safe">
          <div className="flex min-h-14 items-center gap-2 px-1">
            <IconButton icon="back" label="Back to your trips" onClick={leaveTrip} />
            <Skeleton variant="text" lines={1} width={160} />
          </div>
        </div>
        <main className="mx-auto px-4 py-6 md:max-w-[44rem]">
          <Skeleton variant="list" lines={5} />
        </main>
      </div>
    )
  }

  // A failed load (offline, a hiccup) is not the same as "no such trip": LoadFailure says which, and offers Retry only where it can help.
  if (!trip) {
    return <LoadFailure error={tripError} onRetry={() => void refetchTrip()} onBack={leaveTrip} />
  }
  // Without the people there is nobody to say anything about: not who is coming, and not who owes.
  if (peopleFailed) {
    return <LoadFailure error={participantsQuery.error} onRetry={() => void participantsQuery.refetch()} onBack={leaveTrip} />
  }

  const openQuickCapture = () => {
    if (write.moneyLocked) {
      showToast({ type: 'info', message: write.moneyLocked === 'frozen' ? FROZEN_REFUSAL : ARCHIVED_REFUSAL })
      return
    }
    setQuickCaptureOpenCount((c) => c + 1)
    setQuickCaptureOpen(true)
  }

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

  const finished = isTripFinished(trip)
  const addItems = addSheetItems({
    intents: addIntents,
    isMember,
    canManage: isOrganizer,
    archived,
    moneyLocked: !!write.moneyLocked,
    finished,
    me: myParticipant,
  })

  const pickAdd = (key: AddSheetKey) => {
    if (key === 'expense') openQuickCapture()
    else if (key === 'todo') setNewTodoOpen(true)
    else if (key === 'note') setNoteOpen(true)
    else {
      setAddToPlanAsQuestion(false)
      setAddToPlanIntent(key)
      setAddToPlanOpen(true)
    }
  }

  const openConsole = (view?: ConsoleView) => {
    // Some callers pass this straight to onClick, so anything that is not a view means the first one.
    setConsoleView(view && CONSOLE_VIEWS.includes(view) ? view : 'waiting')
    setConsoleOpen(true)
  }

  // Only what an organiser may change is offered on a trip that can be changed.
  const menuGroups: TripMenuEntry[][] = [
    [
      { key: 'search', icon: 'search', label: 'Search this trip', meta: 'Plan, bookings, expenses, people, notes', onSelect: openSearch },
      ...(isOrganizer && !archived
        ? ([{ key: 'invite', icon: 'person-add', label: 'Invite someone', onSelect: () => setAddParticipantModalOpen(true) }] satisfies TripMenuEntry[])
        : []),
      { key: 'calendar', icon: 'plan', label: 'Add to your calendar', onSelect: () => setCalendarOpen(true) },
      { key: 'profile', icon: 'person', label: 'Profile', onSelect: () => setProfileOpen(true) },
    ],
    isOrganizer
      ? [
          { key: 'console', icon: 'tools', label: 'Organiser tools', onSelect: () => openConsole() },
          ...(archived
            ? []
            : ([
                { key: 'edit', icon: 'edit', label: 'Edit trip', onSelect: () => setEditModalOpen(true) },
                { key: 'replies', icon: 'people', label: 'Replies and places', onSelect: () => setReplyTrackingOpen(true) },
              ] satisfies TripMenuEntry[])),
          ...(!archived && chatAvailability?.canManage
            ? ([{ key: 'assistant', icon: 'settings', label: 'Assistant settings', onSelect: () => setAssistantSettingsOpen(true) }] satisfies TripMenuEntry[])
            : []),
          ...(trip.status === 'trip_completed' ? ([{ key: 'recap', icon: 'flag', label: 'Recap', onSelect: () => setRecapOpen(true) }] satisfies TripMenuEntry[]) : []),
        ]
      : [],
    lifecycleEntries.map((entry) => ({
      key: entry.key,
      icon: entry.icon,
      label: entry.label,
      danger: entry.key === 'delete',
      onSelect: () => {
        if (entry.key === 'hide') void toggleHidden()
        else setLifecycleSheet(entry.key)
      },
    })),
  ]

  const toShellTab = (id: SpaceId): AppShellTabItem => {
    // The count is Today's: hidden at 0 and until it has loaded.
    const count = id === 'today' && todoCount ? todoCount : undefined
    return {
      key: id,
      label: SPACE_META[id].label,
      icon: <Icon name={SPACE_META[id].icon} />,
      isActive: activeSpace === id,
      count,
      overdue: count !== undefined && todosOverdue,
      ariaLabel: count !== undefined ? `${SPACE_META[id].label}, ${count} ${count === 1 ? 'to-do' : 'to-dos'}${todosOverdue ? ', some past their date' : ''}` : undefined,
      onClick: () => {
        // Tapping Today while on Today goes to the to-dos.
        if (id === 'today' && activeSpace === 'today') {
          if (document.getElementById(YOUR_TODOS_ANCHOR_ID)) setTodosScrollNonce((n) => n + 1)
        } else goSpace(id)
      },
    }
  }

  const shellTabs: AppShellTabItem[] = SPACE_IDS.map(toShellTab)
  // Desktop sidebar only: Search, and Organiser tools (sheets, not spaces, so never active).
  const sidebarExtras: AppShellTabItem[] = [
    { key: 'search', label: 'Search this trip', icon: <Icon name="search" />, onClick: openSearch },
    ...(isOrganizer ? [{ key: 'console', label: 'Organiser tools', icon: <Icon name="tools" />, onClick: () => openConsole() }] : []),
  ]

  const openResult = (result: SearchResult) => {
    const target = result.target
    if (!target) return
    if ('open' in target) {
      const to = resolveOpenParam(target.open)
      if (!to) return
      openFromAddress.current = false
      setPendingOpen(to)
    } else if ('expense' in target) navigate(expensePath(trip.id, target.expense))
    else if (target.space === 'people') goSpace('people')
    else {
      goSpace('today')
      if (target.notes) setNotesNonce((n) => n + 1)
    }
  }

  const chatContext = activeSpace === 'money' ? (moneyInitialScreen.screen ?? 'expenses') : activeSpace

  return (
    // --header-h is set here, not on :root: sheets are portals outside this element, so their sticky rows keep sticking to the sheet's own top.
    <div style={{ '--header-h': `${headerSticks ? headerHeight : 0}px` } as CSSProperties} className="min-h-screen bg-[var(--surface-page)]">
      <AppShell
        tabs={shellTabs}
        sidebarExtras={sidebarExtras}
        onAdd={addItems.length > 0 ? () => setAddOpen(true) : undefined}
        sidebarHeader={
          <Button variant="quiet" fullWidth leftIcon={<Icon name="back" size={20} />} onClick={leaveTrip}>
            Back to your trips
          </Button>
        }
        // No wrapper element round it, so the header can stick for the whole page.
        header={
          <TripHeader
            ref={headerRef}
            sticky={headerSticks}
            name={trip.name}
            subline={activeSpace === 'today' ? undefined : tripDetailSubline(trip, today)}
            onBack={leaveTrip}
            onAsk={chatOn && !archived ? () => setChatOpen(true) : undefined}
            menuOpen={menuOpen}
            onMenu={() => setMenuOpen(true)}
          />
        }
      >
        {archived && (
          <div className="mx-auto px-4 pt-4 md:max-w-[44rem]">
            <Banner
              tone="warn"
              role="status"
              action={
                write.canUnarchive ? (
                  <Button variant="secondary" size="sm" onClick={() => setLifecycleSheet('archive')}>
                    Unarchive
                  </Button>
                ) : undefined
              }
            >
              {ARCHIVED_BANNER}
            </Banner>
          </div>
        )}

        {/* Space content, one error boundary per space. `relative`: in-content sticky elements stay under the chrome. */}
        <div className="relative mx-auto px-4 py-6 md:max-w-[44rem]">
        {activeSpace === 'today' && (
            <ErrorBoundary label="Today">
              <todayTabConfig.Component
                trip={trip}
                effectiveStage={effectiveStage}
                isOrganizer={isOrganizer}
                onNavigate={(spaceId) => goSpace(LEGACY_TAB_TO_SPACE[spaceId] ?? 'today')}
                onOpenConsole={openConsole}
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
              <PlanTab trip={trip} focus={planFocus} onNavigate={(tabId) => goSpace(LEGACY_TAB_TO_SPACE[tabId] ?? 'plan')} />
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
              <PeopleTab tripId={trip.id} onOpenTravel={() => setTravelDetailsOpen(true)} />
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
        onGone={tripGone}
      />

      <SheetKeyScope sheetKey="menu">
        <TripMenu isOpen={menuOpen} onClose={() => setMenuOpen(false)} tripName={trip.name} groups={menuGroups} />
      </SheetKeyScope>

      {replyTrackingOpen && (
        <SheetKeyScope sheetKey="replies">
          <ConfirmationSettingsSheet isOpen onClose={() => setReplyTrackingOpen(false)} tripId={trip.id} isOrganizer={isOrganizer} />
        </SheetKeyScope>
      )}

      {/* Ask sheet: the header's button opens this; lazy-mounted on first open.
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
          Organising list, the trip menu and the desktop sidebar. */}
      {isOrganizer && consoleOpen && (
        <Modal isOpen={consoleOpen} onClose={() => setConsoleOpen(false)} size="xl" title="Organiser tools" historyKey="console">
          <ErrorBoundary label="Organiser tools">
            <OrganizerConsole tripId={trip.id} initialView={consoleView} />
          </ErrorBoundary>
        </Modal>
      )}

      {/* Recap — entry card lives on Today (completed); component stays reachable here. */}
      {recapOpen && (
        <Modal isOpen={recapOpen} onClose={() => setRecapOpen(false)} size="xl" title="Recap" historyKey="recap">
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

      {searchOpen && (
        <SheetKeyScope sheetKey="search">
          <SearchSheet tripId={trip.id} userId={user?.id} today={today} onClose={() => setSearchOpen(false)} onOpen={openResult} />
        </SheetKeyScope>
      )}

      {/* The bottom bar's Add, and what it opens. */}
      <SheetKeyScope sheetKey="add">
        <AddSheet isOpen={addOpen} onClose={() => setAddOpen(false)} items={addItems} onPick={pickAdd} />
      </SheetKeyScope>

      {canAddToPlan && (
        <SheetKeyScope sheetKey="add-to-plan">
          <AddToPlanSheet isOpen={addToPlanOpen} onClose={() => setAddToPlanOpen(false)} trip={trip} defaultIsVote={addToPlanAsQuestion} initialIntent={addToPlanIntent} />
        </SheetKeyScope>
      )}

      <SheetKeyScope sheetKey="new-todo">
        <NewTodoSheet tripId={trip.id} isOpen={newTodoOpen} onClose={() => setNewTodoOpen(false)} />
      </SheetKeyScope>

      {noteOpen && (
        <SheetKeyScope sheetKey="note">
          <NoteComposer tripId={trip.id} defaultType="note" onPosted={() => setNoteOpen(false)} onCancel={() => setNoteOpen(false)} />
        </SheetKeyScope>
      )}

      {myParticipant && (
        <SheetKeyScope sheetKey="rsvp">
          <StatusModalLater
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

      {/* Profile (with Sign out) and the calendar link, reachable from inside a trip. */}
      <CalendarLinkSheetLater readOnly={archived} tripId={trip.id} isOpen={calendarOpen} onClose={() => setCalendarOpen(false)} />
      {currentUserRow && (
        <ProfileModal
          isOpen={profileOpen}
          onClose={closeProfile}
          user={currentUserRow}
          onUpdate={() => queryClient.invalidateQueries({ queryKey: queryKeys.currentUser(user?.id) })}
        />
      )}
    </div>
  )
}

function nameOf(participants: ParticipantWithUser[], userId: string | undefined): string {
  const p = participants.find((x) => x.user_id === userId)
  return p?.user.full_name?.split(' ')[0] || 'them'
}
