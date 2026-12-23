import { MetaText } from '../../../components/ui/MetaText'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Card, Disclosure, EmptyState, Icon, Row, Section, Skeleton } from '../../../components/ui'
import { ANSWER_BY_CLASS, QuestionSheet, useQuestionAnswers } from '../../decisions'
import { readableTitle } from '../../../lib/readableTitle'
import { isTripFinished } from '../../../lib/answers/answers'
import { isIdeasBucket } from '../../../lib/ideasBucket'
import { useTodos } from '../../../lib/queries/useTodos'
import { DEEP_LINKS } from '../../../lib/todos/copy'
import type { Trip } from '../../../types'
import type { UseQuestionListResult } from '../lib/useQuestionList'
import {
  ANSWER_ALL_SEARCH,
  NOTHING_OPEN_NOTE,
  GROUP_HEADINGS,
  questionStatusLine,
  questionsEmptyState,
  showAnswerAll,
  type QuestionEntry,
} from '../lib/questionsModel'
import type { SectionWithOptions } from '../../../lib/queries/usePlanning'

// one-primary: "Ask the group" shows only when there is nothing to list; "Answer all" and "Answer" are either/or.
export interface QuestionsViewProps {
  trip: Trip
  list: UseQuestionListResult
  /** useTripPermissions().canManageTrip: Manage is offered inside each question. */
  canManage: boolean
  /** Question to open (`?open=question:<id>` for one with nothing left to answer). */
  highlight?: { id: string; nonce: number } | null
  /** Organisers' "Ask the group" (opens the Add sheet as a question). */
  onAsk?: () => void
  /** Organisers' starter questions (empty plan). */
  onCreateStarters?: () => void
  creatingStarters?: boolean
  starterTitles?: string[]
}

/**
 * Links already opened, per trip screen (its <main>): leaving the Questions lens and coming back unmounts this view, and must not open the same
 * question again.
 */
const openedLinks = new WeakMap<Element, Set<string>>()

type Entry = QuestionEntry<SectionWithOptions>

/**
 * Plan > Questions: a title and one status line per question, grouped Needs your answer -> Open -> Decided -> Booked -> Ideas -> Closed. Everything else
 * about a question is in its sheet. No vote logic here.
 */
export function QuestionsView({
  trip,
  list,
  canManage,
  highlight = null,
  onAsk,
  onCreateStarters,
  creatingStarters = false,
  starterTitles = [],
}: QuestionsViewProps) {
  const { groups, bookedOptionIds, isLoading, isError, refetch } = list
  const navigate = useNavigate()
  const { holding } = useTodos(trip.id)
  const [openId, setOpenId] = useState<string | null>(null)

  const highlightId = highlight?.id
  const highlightNonce = highlight?.nonce
  useEffect(() => {
    if (!highlightId || isLoading) return
    const screen = document.querySelector('main') ?? document.body
    const opened = openedLinks.get(screen) ?? new Set<string>()
    openedLinks.set(screen, opened)
    const key = `${trip.id}:${highlightId}:${highlightNonce}`
    if (opened.has(key)) return
    opened.add(key)
    setOpenId(highlightId)
  }, [trip.id, highlightId, highlightNonce, isLoading])

  if (isLoading) return <Skeleton variant="list" lines={4} />

  if (isError) {
    return (
      <EmptyState
        title="Couldn’t load the questions"
        description="Check your connection and try again."
        action={
          <Button variant="secondary" onClick={refetch}>
            Try again
          </Button>
        }
      />
    )
  }

  const sheet = openId && (
    <QuestionSheet key={openId} isOpen onClose={() => setOpenId(null)} trip={trip} sectionId={openId} canManage={canManage} bookedOptionIds={bookedOptionIds} />
  )

  if (groups.total === 0) {
    const empty = questionsEmptyState(canManage, isTripFinished(trip))
    const starters = empty.showStarters && !!onCreateStarters && starterTitles.length > 0
    return (
      <>
        <EmptyState
          title={empty.title}
          description={empty.showAsk ? empty.description : undefined}
          action={
            empty.showAsk && (onAsk || starters) ? (
              <div className="w-full space-y-4">
                {onAsk && (
                  <Button onClick={onAsk} fullWidth>
                    Ask the group
                  </Button>
                )}
                {starters && (
                  <div className="space-y-2">
                    <p className="text-meta text-[var(--text-muted)]">Or start with: {starterTitles.join(' ')}</p>
                    <Button variant="secondary" onClick={onCreateStarters} isLoading={creatingStarters} fullWidth>
                      Set up these questions
                    </Button>
                  </div>
                )}
              </div>
            ) : undefined
          }
        />
        {sheet}
      </>
    )
  }

  // While to-dos wait for the reply nothing is asked for: those questions sit under Open, and can still be opened and answered.
  const needs = holding ? [] : groups.open.slice(0, groups.needsAnswerCount)
  const rest = groups.open.slice(needs.length)
  const ideas = rest.filter((e) => isIdeasBucket(e.section))
  const open = rest.filter((e) => !isIdeasBucket(e.section))
  const [first, ...others] = needs

  const row = (entry: Entry, leading?: 'check' | 'ticket') => (
    <QuestionRow
      key={entry.section.id}
      trip={trip}
      entry={entry}
      bookedOptionIds={bookedOptionIds}
      canManage={canManage}
      needsAnswer={needs.includes(entry)}
      leading={leading}
      onOpen={() => setOpenId(entry.section.id)}
    />
  )

  return (
    <div className="space-y-6">
      {first && (
        <Section title="Needs your answer">
          <div className="space-y-3">
            <Card noPadding>
              {row(first)}
              <div className="px-4 pb-4 pt-2">
                {showAnswerAll(needs.length) ? (
                  <Button fullWidth onClick={() => navigate(ANSWER_ALL_SEARCH)}>
                    Answer all ({needs.length})
                  </Button>
                ) : (
                  <Button fullWidth onClick={() => navigate(DEEP_LINKS.question(first.section.id))}>
                    Answer
                  </Button>
                )}
              </div>
            </Card>
            {others.length > 0 && <Card noPadding>{others.map((e) => row(e))}</Card>}
          </div>
        </Section>
      )}

      {/* With some under "Needs your answer" these are the rest, and the number must not read as all that are open. */}
      {open.length > 0 ? (
        <Section title={needs.length ? GROUP_HEADINGS.alsoOpen : GROUP_HEADINGS.open} count={open.length}>
          <Card noPadding>{open.map((e) => row(e))}</Card>
        </Section>
      ) : (
        needs.length === 0 && <p className="text-body text-[var(--text-muted)]">{NOTHING_OPEN_NOTE}</p>
      )}

      {groups.decided.length > 0 && (
        <Section title={GROUP_HEADINGS.decided} count={groups.decided.length}>
          <Card noPadding>{groups.decided.map((e) => row(e, 'check'))}</Card>
        </Section>
      )}

      {groups.booked.length > 0 && (
        <Section title={GROUP_HEADINGS.booked} count={groups.booked.length}>
          <Card noPadding>{groups.booked.map((e) => row(e, 'ticket'))}</Card>
        </Section>
      )}

      {ideas.length > 0 && (
        <Card noPadding>
          {ideas.map((e) => (
            <IdeasRow key={e.section.id} trip={trip} section={e.section} onOpen={() => setOpenId(e.section.id)} />
          ))}
        </Card>
      )}

      {groups.closed.length > 0 && (
        <Card noPadding>
          <Disclosure title={`${GROUP_HEADINGS.closed} (${groups.closed.length})`}>
            <div className="border-t border-[var(--border-subtle)]">{groups.closed.map((e) => row(e))}</div>
          </Disclosure>
        </Card>
      )}

      {sheet}
    </div>
  )
}

function QuestionRow({
  trip,
  entry,
  bookedOptionIds,
  canManage,
  needsAnswer,
  leading,
  onOpen,
}: {
  trip: Trip
  entry: Entry
  bookedOptionIds: ReadonlySet<string>
  canManage: boolean
  needsAnswer: boolean
  leading?: 'check' | 'ticket'
  onOpen: () => void
}) {
  const { card } = useQuestionAnswers(trip, entry.section, { bookedOptionIds })
  const status = questionStatusLine({ card, needsAnswer, canManage })
  return (
    <Row
      id={`question-${entry.section.id}`}
      data-testid="question-row"
      leading={leading && <Icon name={leading} size={20} />}
      title={readableTitle(card.title).text}
      meta={
        status.text || status.deadline ? (
          <MetaText parts={[...status.text.split(' · '), status.deadline && <span className={ANSWER_BY_CLASS[status.deadline.tone]}>{status.deadline.label}</span>]} />
        ) : undefined
      }
      onClick={onOpen}
      aria-haspopup="dialog"
    />
  )
}

/** The Ideas list is one row: how many there are, and the most liked once that may be shown. */
function IdeasRow({ trip, section, onOpen }: { trip: Trip; section: SectionWithOptions; onOpen: () => void }) {
  const { control } = useQuestionAnswers(trip, section)
  const total = control.rows.length
  const top = control.results.visible ? [...control.rows].sort((a, b) => (b.count ?? 0) - (a.count ?? 0))[0] : undefined
  const meta = top && (top.count ?? 0) > 0 ? `Most liked: ${top.title}` : total === 1 ? '1 idea' : `${total} ideas`
  return <Row id={`question-${section.id}`} leading={<Icon name="idea" size={20} />} title="Ideas" meta={meta} onClick={onOpen} aria-haspopup="dialog" />
}
