import { MetaText } from '../../components/ui/MetaText'
import { useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Button, Card, Icon, Input, Modal, Row, Section, type IconName } from '../../components/ui'
import { CopyText } from '../../components/ui/CopyText'
import { focusThing } from '../../components/ui/focusThing'
import { useTimeline } from '../../lib/queries/useTimeline'
import { useSections } from '../../lib/queries/usePlanning'
import { useBookings } from '../../lib/queries/useBookings'
import { usePlaces } from '../../lib/queries/usePlaces'
import { useExpenses } from '../../lib/queries/useExpenses'
import { useParticipants } from '../../lib/queries/useTrip'
import { useNotes } from '../../lib/queries/useNotes'
import { useActions } from '../../lib/queries/useActions'
import { useChecklists } from '../../lib/queries/useChecklists'
import { useEssentials } from '../../lib/queries/useEssentials'
import { GROUP_TITLES, matchParts, queryWords, resultsFor, searchTrip, type SearchData, type SearchGroup, type SearchResult } from './searchTrip'
import { readRecent, rememberRecent } from './recent'

const PER_GROUP = 5

const GROUP_ICON: Record<SearchGroup, IconName> = {
  plan: 'plan',
  questions: 'question',
  bookings: 'ticket',
  places: 'pin',
  expenses: 'receipt',
  people: 'person',
  notes: 'note',
  todos: 'todos',
  essentials: 'key',
}

export interface SearchSheetProps {
  tripId: string
  userId: string | undefined
  /** The trip's own date. */
  today: string
  onClose: () => void
  /** Called after the sheet has been asked to close. */
  onOpen: (result: SearchResult) => void
}

/** The same reads the trip's pages use, so what is already there is searched at once and without signal. */
function useSearchData(tripId: string, today: string): { data: SearchData; reading: boolean; missing: boolean } {
  const events = useTimeline(tripId)
  const sections = useSections(tripId)
  const bookings = useBookings(tripId)
  const places = usePlaces(tripId)
  const money = useExpenses(tripId)
  const participants = useParticipants(tripId)
  const notes = useNotes(tripId)
  const actions = useActions(tripId)
  const checklists = useChecklists(tripId)
  const essentials = useEssentials(tripId)
  const all = [events, sections, bookings, places, money, participants, notes, actions, checklists]
  const data = useMemo<SearchData>(
    () => ({
      events: events.data,
      sections: sections.data,
      bookings: bookings.data,
      places: places.data,
      expenses: money.data?.expenses,
      participants: participants.data,
      notes: notes.data,
      actions: actions.data,
      checklists: checklists.data,
      essentials: essentials.items,
      today,
    }),
    [events.data, sections.data, bookings.data, places.data, money.data, participants.data, notes.data, actions.data, checklists.data, essentials.items, today]
  )
  return { data, reading: all.some((q) => q.isLoading), missing: all.some((q) => q.data === undefined) }
}

function Marked({ text, words }: { text: string; words: string[] }) {
  return (
    <>
      {matchParts(text, words).map((part, i) =>
        part.match ? (
          <span key={i} data-match="" className="font-semibold">
            {part.text}
          </span>
        ) : (
          part.text
        )
      )}
    </>
  )
}

/** "Search this trip": one field, results as it is typed into, and the last things opened when it is empty. */
export function SearchSheet({ tripId, userId, today, onClose, onOpen }: SearchSheetProps) {
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<ReadonlySet<SearchGroup>>(new Set())
  const [recentKeys] = useState(() => readRecent(userId, tripId))
  const { data, reading, missing } = useSearchData(tripId, today)
  const field = useRef<HTMLInputElement>(null)
  // After the sheet has noted who opened it (its effect runs first), so that closing gives the focus back there.
  useEffect(() => field.current?.focus({ preventScroll: true }), [])

  const words = useMemo(() => queryWords(query), [query])
  const groups = useMemo(() => searchTrip(query, data), [query, data])
  const recent = useMemo(() => resultsFor(recentKeys, data), [recentKeys, data])

  const remember = (result: SearchResult) => rememberRecent(userId, tripId, result.key)
  const resultRow = (result: SearchResult) => (
    <Row
      key={result.key}
      leading={<Icon name={GROUP_ICON[result.group]} />}
      title={<Marked text={result.title} words={words} />}
      // Each part by itself, so that no line starts or ends with a dot.
      meta={result.meta ? <MetaText parts={result.meta.split(' · ').map((part) => <Marked key={part} text={part} words={words} />)} /> : undefined}
      onClick={
        result.target
          ? () => {
              remember(result)
              onClose()
              onOpen(result)
            }
          : undefined
      }
      action={result.copy ? <CopyText text={result.copy.text} what={result.copy.what} onCopy={() => remember(result)} /> : undefined}
    />
  )

  /** The button goes with the tap: on to the first row it added. */
  const showAll = (group: SearchGroup, button: HTMLElement) => {
    const section = button.closest('section')
    flushSync(() => setExpanded((prev) => new Set(prev).add(group)))
    const row = section?.querySelectorAll<HTMLElement>('[data-row]')[PER_GROUP]
    focusThing(row?.querySelector<HTMLElement>('button, a[href]') ?? row)
  }

  return (
    <Modal isOpen onClose={onClose} title="Search this trip">
      <div className="space-y-4">
        <Input ref={field} type="search" aria-label="Search this trip" placeholder="A name, a place, a reference" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" enterKeyHint="search" />
        {/* Always here, so that what appears in it is read out: the count, or that there is nothing. */}
        <div role="status" className={words.length > 0 && groups.length === 0 ? 'space-y-1 break-words text-body text-[var(--text-secondary)]' : 'sr-only'}>
          {words.length > 0 && groups.length === 0 ? (
            <>
              <p>{reading ? 'Still looking…' : `Nothing on this trip matches "${query.trim()}".`}</p>
              {!reading && missing && <p className="text-meta text-[var(--text-muted)]">Some of this trip needs signal.</p>}
            </>
          ) : words.length > 0 ? (
            `${groups.reduce((n, g) => n + g.results.length, 0)} found`
          ) : null}
        </div>
        {words.length === 0 ? (
          recent.length > 0 && (
            <Section title="Opened lately">
              <Card noPadding>{recent.map(resultRow)}</Card>
            </Section>
          )
        ) : (
          groups.map(({ group, results }) => {
            const all = expanded.has(group)
            return (
              <Section key={group} title={GROUP_TITLES[group]}>
                <Card noPadding>
                  {(all ? results : results.slice(0, PER_GROUP)).map(resultRow)}
                  {!all && results.length > PER_GROUP && (
                    <div className="row-line px-2 py-2">
                      <Button variant="quiet" size="sm" onClick={(e) => showAll(group, e.currentTarget)}>
                        Show all {results.length}
                      </Button>
                    </div>
                  )}
                </Card>
              </Section>
            )
          })
        )}
      </div>
    </Modal>
  )
}
