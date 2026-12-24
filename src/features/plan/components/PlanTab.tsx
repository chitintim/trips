import { tripWriteState } from '../../trip-lifecycle/lib/tripWritable'
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useState, type CSSProperties } from 'react'
import { Banner, Button, Card, Icon, SegmentedControl, Skeleton, useToast } from '../../../components/ui'
import { useTodos } from '../../../lib/queries/useTodos'
import { inScopeHeadcount } from '../../people/lib/inScopePeople'
import { isConfirmationEnabled } from '../../../lib/tripStatus'
import { isTripFinished } from '../../../lib/answers/answers'
import { useTripPermissions } from '../../../hooks/useTripPermissions'
import { useParticipants } from '../../../lib/queries/useTrip'
import { useCreateSection } from '../../../lib/queries/usePlanning'
import { lazyWithRetry } from '../../../lib/lazyWithRetry'
import { useElementHeight, useWindowHeight } from '../../../lib/useElementHeight'
import { maySitStuck, stuckHeader } from '../../../lib/stickiness'
import { usePlanItems } from '../lib/usePlanItems'
import type { PlanItem } from '../lib/planItems'
import { itemRef, resolveSelectedItem, type PlanItemRef } from '../lib/selectedItem'
import { PlanBoard } from './PlanBoard'
import { QuestionsView } from './QuestionsView'
import { useQuestionList } from '../lib/useQuestionList'
import { daysBannerText, defaultLens, type PlanLens } from '../lib/questionsModel'
import { PlanItemSheet } from './PlanItemSheet'
import { AddToPlanSheet } from './AddToPlanSheet'
import { OrganizeSheet } from './OrganizeSheet'
import type { Trip } from '../../../types'
import { buildStarterQuestion } from '../lib/planPayloads'
import { ShareMessageSheet } from '../../../components/ui/ShareMessageSheet'
import { useTripSecrets } from '../../../lib/queries/useTripSecrets'
import { useAuth } from '../../../hooks/useAuth'
import { usePlanShare } from '../lib/usePlanShare'
import { keepPlanView, readPlanView } from '../lib/planView'
import { useTellGroup } from './useTellGroup'

/**
 * Starter questions offered to organizers on a completely empty plan
 * (section machinery stays hidden: users see the questions).
 */
const STARTER_QUESTIONS: Array<{
  title: string
  section_type: 'accommodation' | 'transport' | 'activities'
}> = [
  { title: 'Where are we staying?', section_type: 'accommodation' },
  { title: 'How are we getting there?', section_type: 'transport' },
  { title: 'What do we want to do?', section_type: 'activities' },
]

// The Map lens pulls in react-leaflet/leaflet (~2.7MB). Now that the Plan
// space is wired eagerly into TripDetail (v2.1 four-space nav), the lens is
// lazy-loaded so leaflet stays out of the main chunk until a user actually
// switches to Map — same treatment TripMapTab always had.
const LazyPlanMapLens = lazyWithRetry(() => import('./PlanMapLens').then((m) => ({ default: m.PlanMapLens })))

/** A deep-link hand-off from the shell: open an item's sheet, or scroll to / highlight a question's card. `nonce` re-fires the same target. */
export interface PlanFocus {
  kind: 'item' | 'question'
  id: string
  nonce: number
}

export interface PlanTabProps {
  trip: Trip
  /** `?open=item:<id>` / `?open=question:<id>` (decided question) target. */
  focus?: PlanFocus | null
  /** Cross-space links, e.g. tapping a linked-expense chip to jump to Money. */
  onNavigate?: (tabId: string, params?: { expenseId?: string }) => void
}

/**
 * The unified Plan surface: Questions · Days · Map via a sticky segmented
 * control, with one detail sheet and one creation sheet shared across them.
 * Questions is the opening lens while the viewer owes an answer, otherwise
 * Days (chosen once per mount, so answering the last question does not yank
 * the viewer off the list).
 */
export function PlanTab({ trip, focus = null, onNavigate }: PlanTabProps) {
  const { data: participants } = useParticipants(trip.id)
  const secrets = useTripSecrets(trip.id)
  const { items, isLoading, isError, refetch } = usePlanItems(trip.id)

  const questionList = useQuestionList(trip)
  // While to-dos wait for the reply, the plan neither counts nor chases questions; they can still be opened and answered.
  const { holding } = useTodos(trip.id)
  const createSection = useCreateSection(trip.id)
  const [creatingStarters, setCreatingStarters] = useState(false)
  const { user } = useAuth()
  // The view last chosen here in this session; a link to a question or item still wins (below).
  const [lensChoice, setLensChoice] = useState<PlanLens | null>(() => readPlanView(user?.id, trip.id))
  const share = usePlanShare(trip, items)
  const [sharingPlan, setSharingPlan] = useState(false)
  const tell = useTellGroup(trip)
  const questionsReady = !questionList.isLoading
  // First settled data picks the opening lens; after that only the viewer (or a deep link) changes it.
  const lens: PlanLens = lensChoice ?? (questionsReady ? defaultLens(questionList.groups) : 'days')
  useEffect(() => {
    if (lensChoice === null && questionsReady) setLensChoice(defaultLens(questionList.groups))
  }, [lensChoice, questionsReady, questionList.groups])
  const setLens = useCallback(
    (view: PlanLens) => {
      setLensChoice(view)
      keepPlanView(user?.id, trip.id, view)
    },
    [user?.id, trip.id]
  )
  const { showToast } = useToast()
  // Only a reference to the open item is kept; the item itself is looked up in the live list every render (it follows edits, and the sheet closes if it is deleted).
  const [selectedRef, setSelectedRef] = useState<PlanItemRef | null>(null)
  const selectedItem = useMemo(() => resolveSelectedItem(items, selectedRef), [items, selectedRef])
  const setSelectedItem = (item: PlanItem | null) => setSelectedRef(item ? itemRef(item) : null)
  useEffect(() => {
    if (selectedRef && !isLoading && !selectedItem) {
      setSelectedRef(null)
      showToast({ type: 'info', message: 'That item was removed' })
    }
  }, [selectedRef, selectedItem, isLoading, showToast])
  const [addSheetOpen, setAddSheetOpen] = useState(false)
  const [addSheetDefaultIsVote, setAddSheetDefaultIsVote] = useState(false)
  const [organizeOpen, setOrganizeOpen] = useState(false)

  // Deep link -> item: open its sheet once the plan has loaded. A question
  // target needs the Questions lens, where its card lives (QuestionsView highlights it).
  const [handledNonce, setHandledNonce] = useState(0)
  const [lensBarRef, lensBarHeight] = useElementHeight()
  // Large text: the bars stick only while what is stuck stays a small share of the window (stickiness.ts).
  const [headerRef, headerHeight] = useElementHeight()
  useLayoutEffect(() => headerRef(document.querySelector<HTMLElement>('[data-trip-header]')), [headerRef])
  const windowHeight = useWindowHeight()
  const headerStuck = stuckHeader(headerHeight, windowHeight)
  const barSticks = maySitStuck(lensBarHeight, headerStuck, windowHeight)
  const barStuck = barSticks ? lensBarHeight : 0
  useEffect(() => {
    if (!focus || isLoading || focus.nonce === handledNonce) return
    setHandledNonce(focus.nonce)
    if (focus.kind === 'question') {
      setLens('questions')
      return
    }
    const match = items.find((i) => i.id === focus.id || i.optionId === focus.id || i.eventId === focus.id)
    if (match) setSelectedRef(itemRef(match))
  }, [focus, isLoading, items, handledNonce, setLens])

  const openAddSheet = (defaultIsVote = false) => {
    setAddSheetDefaultIsVote(defaultIsVote)
    setAddSheetOpen(true)
  }

  const { canManageTrip: isOrganizer } = useTripPermissions(trip)
  const tripFinished = isTripFinished(trip)
  const readOnly = !!tripWriteState(trip).readOnly
  const headcount = useMemo(() => inScopeHeadcount(participants || [], isConfirmationEnabled(trip)), [participants, trip])

  const handleCreateStarterQuestions = async () => {
    setCreatingStarters(true)
    try {
      // Each one is saved on its own: one that fails must not silently stop the others, and the person is told how it went.
      const results = await Promise.allSettled(
        STARTER_QUESTIONS.map((q, i) =>
          createSection.mutateAsync(buildStarterQuestion(q, i))
        )
      )
      const failed = results.filter((r) => r.status === 'rejected').length
      if (failed === results.length) {
        showToast({ type: 'error', message: "Couldn't set up the questions", description: 'Check your connection and try again.' })
      } else if (failed > 0) {
        showToast({ type: 'error', message: `${failed} of ${results.length} questions couldn't be set up`, description: 'The others are there. Tap "Set up these questions" again for the rest.' })
      }
    } finally {
      setCreatingStarters(false)
    }
  }

  const handleNavigateToExpense = (expenseId: string) => {
    setSelectedItem(null)
    onNavigate?.('money', { expenseId })
  }

  if (isLoading || (lensChoice === null && !questionsReady)) {
    return (
      <div className="space-y-4">
        <Skeleton variant="card" height={52} />
        <Card>
          <Skeleton variant="list" lines={5} />
        </Card>
      </div>
    )
  }

  if (isError) {
    return (
      <div>
        <Banner
          tone="danger"
          role="alert"
          title="Couldn't load the plan"
          action={
            <Button variant="secondary" onClick={() => refetch()}>
              Try again
            </Button>
          }
        >
          Check your connection.
        </Banner>
      </div>
    )
  }

  const needsAnswer = holding ? 0 : questionList.groups.needsAnswerCount
  // The row draws its own chevron.
  const banner = daysBannerText(needsAnswer)?.replace(/\s*\u2192$/, '') ?? null

  return (
    <div className="relative space-y-4" style={{ '--subheader-h': `${barStuck}px` } as CSSProperties}>
      <div ref={lensBarRef} data-plan-lens-bar className={`${barSticks ? 'sticky top-[var(--header-h,0px)]' : 'relative'} z-30 -mx-4 bg-[var(--surface-page)] px-4 py-1`}>
        <SegmentedControl
          fullWidth
          value={lens}
          onChange={(v) => setLens(v)}
          options={[
            { value: 'questions', label: 'Questions', badge: needsAnswer },
            { value: 'days', label: 'Days' },
            { value: 'map', label: 'Map' },
          ]}
          // A question waiting for this person is amber, not a plain number (the shared control draws the number in grey).
          className="[&_[aria-label$=open]]:rounded-badge [&_[aria-label$=open]]:bg-[var(--surface-warn-soft)] [&_[aria-label$=open]]:px-2 [&_[aria-label$=open]]:text-label [&_[aria-label$=open]]:font-semibold [&_[aria-label$=open]]:text-[var(--text-warn)]"
        />
      </div>

      {lens === 'questions' && (
        <QuestionsView
          trip={trip}
          list={questionList}
          canManage={isOrganizer}
          highlight={focus?.kind === 'question' ? { id: focus.id, nonce: focus.nonce } : null}
          onAsk={tripFinished || readOnly ? undefined : () => openAddSheet(true)}
          onCreateStarters={tripFinished || readOnly ? undefined : handleCreateStarterQuestions}
          creatingStarters={creatingStarters}
          starterTitles={STARTER_QUESTIONS.map((q) => q.title)}
        />
      )}
      {lens === 'days' && (
        <PlanBoard
          trip={trip}
          items={items}
          isOrganizer={isOrganizer}
          onOpenItem={setSelectedItem}
          questionsBanner={banner}
          onOpenQuestions={() => setLens('questions')}
          onChanged={tell.announce}
          stuckAbove={headerStuck + barStuck}
        />
      )}
      {lens === 'map' && (
        <Suspense fallback={<Skeleton variant="card" height={420} />}>
          <LazyPlanMapLens trip={trip} items={items} isOrganizer={isOrganizer} onOpenItem={setSelectedItem} />
        </Suspense>
      )}

      {/* After the content of all three views, once. */}
      {/* An archived trip is over: nothing to send on. */}
      {share.hasAny && !readOnly && (
        <Button variant="quiet" fullWidth className="!mt-6" leftIcon={<Icon name="share" size={20} />} onClick={() => setSharingPlan(true)}>
          Share the whole plan
        </Button>
      )}
      {sharingPlan && <ShareMessageSheet title="Share the whole plan" message={share.plan()} secrets={secrets} onClose={() => setSharingPlan(false)} />}
      {isOrganizer && !readOnly && items.length > 0 && (
        <Button variant="secondary" fullWidth className="!mt-6" onClick={() => setOrganizeOpen(true)}>
          Organise with AI
        </Button>
      )}

      <PlanItemSheet
        isOpen={!!selectedItem}
        onClose={() => setSelectedItem(null)}
        trip={trip}
        item={selectedItem}
        isOrganizer={isOrganizer}
        headcount={headcount}
        onNavigateToExpense={onNavigate ? handleNavigateToExpense : undefined}
        onChanged={tell.announce}
      />
      {tell.sheet}

      {isOrganizer && <AddToPlanSheet isOpen={addSheetOpen} onClose={() => setAddSheetOpen(false)} trip={trip} defaultIsVote={addSheetDefaultIsVote} />}

      {isOrganizer && <OrganizeSheet isOpen={organizeOpen} onClose={() => setOrganizeOpen(false)} trip={trip} />}
    </div>
  )
}
