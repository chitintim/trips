import { MetaText } from '../../../components/ui/MetaText'
import { useMemo, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { formatRelative, todayLocal } from '../../../lib/time'
import { ShareMessageSheet } from '../../../components/ui/ShareMessageSheet/ShareMessageSheet'
import { useActivityFeed } from '../../../lib/queries/useActivityFeed'
import { useTripActivityLog } from '../lib/activity'
import { groupMessage, nameList } from '../lib/reminderText'
import { useReceiptNames } from '../lib/useReceiptNames'
import { remindedToday } from '../lib/reminded'
import { Badge, Button, Card, EmptyState, Icon, Row, Section, SegmentedControl, Skeleton, UserAvatar, formatDeadlineLabel } from '../../../components/ui'
import { useAuth } from '../../../hooks/useAuth'
import { useTripPermissions } from '../../../hooks/useTripPermissions'
import { useParticipants, useTrip } from '../../../lib/queries/useTrip'
import { useBookings } from '../../../lib/queries/useBookings'
import { useActions } from '../../../lib/queries/useActions'
import { todayOfTrip, zoneOfTrip } from '../lib/tripClock'
import { useNotifications } from '../../../lib/queries/useNotifications'
import { useWaitingOn } from '../../../lib/queries/useTodos'
import { useTripSecrets } from '../../../lib/queries/useTripSecrets'
import { isTripFinished } from '../../../lib/answers/answers'
import { WAITING_ON_EMPTY, anyOrganizerLabel, formatDayMonth } from '../../../lib/todos/copy'
import type { Todo, WaitingOnItem, WaitingOnPerson } from '../../../lib/todos/types'
import { ActionsSheet } from '../../actions/components/ActionsSheet'
import { NEW_TODO_LABEL, doneCountLabel, leftLabel } from '../../actions/lib/todoLabels'
import { shownTitle } from '../../actions/lib/todoText'
import {
  escalatedUserIds,
  isOrganiserOwn,
  lastRemindedByUser,
  showLastReminded,
  todoToBlocker,
  computeActionGaps,
  upcomingCancellationDeadlines,
  type Blocker,
} from '../lib/blockers'
import { parseChaseSettings } from '../lib/chaseSettings'
import { useRsvpStandings } from '../../people/lib/useRsvpStanding'
import { notAskingLine } from '../../people/lib/peopleSummary'
import { NudgeDraftSheet } from './NudgeDraftSheet'
import { useTripEmails } from '../../../lib/queries/useTripContacts'
import { NOT_JOINED_WORDS, NO_ADDRESSES, addressesBeside, notJoinedSentence } from '../../people/lib/contacts'
import { SendTripLink } from '../../people/components/SendTripLink'
import type { Trip } from '../../../types'

type WaitingView = 'person' | 'item'

export interface WaitingOnBoardProps {
  trip: Trip
  /** Something above holds the page's one filled button: "New to-do" is outlined. */
  quietNew?: boolean
}

interface NudgeTarget {
  userId: string
  name: string
  blocker: Blocker
  /** The to-dos the message is about; null: all of theirs. Read again from the live list, so it never asks for what has been done. */
  todoIds: string[] | null
}

interface EverybodyTarget {
  itemId: string
  userIds: string[]
  /** userId -> their to-do for it, to say when somebody has done it while the message is open. */
  todoIds: Record<string, string>
  message: string
}

/** "5 things" */
function thingsLabel(count: number): string {
  return `${count}\u00a0${count === 1 ? 'thing' : 'things'}`
}

/** A row that opens what is under it, with the chevron pointing the way. */
function OpenableRow({ open, onToggle, leading, title, meta, badge, children }: {
  open: boolean
  onToggle: () => void
  leading?: ReactNode
  title: ReactNode
  meta?: ReactNode
  badge?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="row-line">
      <Row
        leading={leading}
        title={title}
        meta={meta}
        aria-expanded={open}
        chevron={false}
        onClick={onToggle}
        trailing={
          <span className="flex items-center gap-2">
            {badge}
            <Icon name={open ? 'up' : 'down'} size={20} className="text-[var(--text-muted)]" />
          </span>
        }
      />
      {open && <div className="inset-line">{children}</div>}
    </div>
  )
}

/**
 * The organiser's mirror of everyone's to-dos (UX redesign 3.6): the same
 * engine as "Your to-dos", run for every person, shown By person or By item.
 * Each person's row opens exactly their own to-do list, so this board and the
 * participant's screen cannot disagree. Tasks appear as items; "New to-do"
 * opens the To-dos sheet to create or edit one.
 */
export function WaitingOnBoard({ trip, quietNew = false }: WaitingOnBoardProps) {
  const tripId = trip.id
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const { canManageTrip } = useTripPermissions(trip)
  const { waitingOn, isLoading } = useWaitingOn(tripId)
  const { data: participants } = useParticipants(tripId)
  const { refetch: refetchTrip } = useTrip(tripId)
  const { refetch: refetchParticipants } = useParticipants(tripId)
  const { data: notifications } = useNotifications(tripId)
  const { data: bookings } = useBookings(tripId)
  const { data: actions } = useActions(tripId)

  const [view, setView] = useState<WaitingView>('person')
  const [openId, setOpenId] = useState<string | null>(null)
  const [nudge, setNudge] = useState<NudgeTarget | null>(null)
  const [todosOpen, setTodosOpen] = useState(false)
  const [everybody, setEverybody] = useState<EverybodyTarget | null>(null)
  const { data: activity } = useActivityFeed(tripId)
  const logActivity = useTripActivityLog(tripId)
  const emails = useTripEmails(canManageTrip ? tripId : undefined)
  const secrets = useTripSecrets(tripId)
  const receiptNames = useReceiptNames(tripId)
  const addresses = useMemo(
    () => (emails.available ? addressesBeside(participants ?? [], emails.emailOf) : NO_ADDRESSES),
    [emails, participants]
  )
  const unjoined = (userId: string) => emails.available && !emails.hasJoined(userId)

  const people = useMemo(() => {
    const map = new Map<string, { name: string; avatarUrl: unknown; avatarData: unknown }>()
    for (const p of participants ?? []) {
      map.set(p.user_id, {
        name: p.user?.full_name || 'Someone',
        avatarUrl: p.user?.avatar_url ?? null,
        avatarData: p.user?.avatar_data ?? null,
      })
    }
    return map
  }, [participants])

  const lastReminded = useMemo(() => lastRemindedByUser(notifications ?? []), [notifications])
  const escalated = useMemo(
    () => escalatedUserIds(notifications ?? [], parseChaseSettings(trip.chase_settings).max_reminders),
    [notifications, trip.chase_settings]
  )
  const gaps = useMemo(
    () => computeActionGaps(actions ?? [], participants ?? [], todayOfTrip(trip), trip.start_date ?? null),
    [actions, participants, trip]
  )
  const zone = zoneOfTrip(trip)
  const deadlines = useMemo(() => upcomingCancellationDeadlines(bookings ?? [], Date.now(), undefined, zone), [bookings, zone])
  const standings = useRsvpStandings(trip, participants)
  const notAsking = useMemo(
    () =>
      notAskingLine(
        (participants ?? []).flatMap((p) => {
          const standing = standings.get(p.user_id)
          return standing ? [{ name: p.user?.full_name || 'Someone', standing }] : []
        })
      ),
    [participants, standings]
  )

  if (isLoading) return <Skeleton variant="list" lines={5} />

  if (!waitingOn) {
    return (
      <EmptyState
        title="Couldn't load who you're waiting on"
        description="Check your connection and try again."
        action={
          <Button
            variant="secondary"
            onClick={() => {
              refetchTrip()
              refetchParticipants()
              void queryClient.refetchQueries({ predicate: (q) => q.state.status === 'error' })
            }}
          >
            Try again
          </Button>
        }
      />
    )
  }

  const nameOf = (userId: string) => people.get(userId)?.name ?? waitingOn.byPerson.find((p) => p.userId === userId)?.name ?? 'Someone'
  const canNudge = (userId: string, todo: Todo) => canManageTrip && !isOrganiserOwn(todo) && userId !== user?.id
  /** A reminder about these to-dos, or (`todos` null) about everything they owe. */
  const startNudge = (userId: string, todos: Todo[] | null) => {
    const list = todos ?? (waitingOn.byUser.get(userId) ?? []).filter((t) => canNudge(userId, t))
    if (list.length === 0) return
    setNudge({ userId, name: nameOf(userId), blocker: todoToBlocker(list[0]), todoIds: todos ? todos.map((t) => t.id) : null })
  }
  const nudgeItems = nudge
    ? (waitingOn.byUser.get(nudge.userId) ?? []).filter((t) => canNudge(nudge.userId, t) && (!nudge.todoIds || nudge.todoIds.includes(t.id))).map(todoToBlocker)
    : []
  const reminders = remindedToday(activity ?? [], todayLocal())
  const doneSince = everybody
    ? everybody.userIds.filter((userId) => !waitingOn.byUser.get(userId)?.some((t) => t.id === everybody.todoIds[userId]))
    : []
  /** By first name; the whole name where two people in the list would read the same. */
  const shortNamesOf = (userIds: string[]) => {
    const firsts = userIds.map((id) => nameOf(id).split(' ')[0])
    return userIds.map((id, i) => (firsts.indexOf(firsts[i]) === firsts.lastIndexOf(firsts[i]) ? firsts[i] : nameOf(id)))
  }
  const everybodyIntro = () => {
    if (!everybody) return undefined
    const still = everybody.userIds.filter((id) => !doneSince.includes(id))
    return [
      doneSince.length > 0 ? `${nameList(shortNamesOf(doneSince))} ${doneSince.length === 1 ? 'has' : 'have'} done it since you opened this.` : null,
      still.length > 0 ? `Still to do it: ${nameList(shortNamesOf(still))}. The message doesn't name anybody.` : null,
    ]
      .filter(Boolean)
      .join(' ')
  }
  const nothing = waitingOn.byPerson.length === 0
  const tripFinished = isTripFinished(trip)
  const mayAdd = canManageTrip && !tripFinished
  const toggle = (id: string) => setOpenId((current) => (current === id ? null : id))

  const personRow = (person: WaitingOnPerson) => {
    const info = people.get(person.userId)
    const reminded = lastReminded.get(person.userId)
    const first = person.todos.find((t) => canNudge(person.userId, t))
    const out = unjoined(person.userId)
    const after = [
      // Nothing is emailed to somebody who has not joined, so that stands where "Reminded" would.
      out
        ? NOT_JOINED_WORDS
        : reminders.has(person.userId)
          ? 'Reminded today'
          : reminded && showLastReminded(reminded, tripFinished)
            ? `Last reminded ${formatRelative(reminded).toLowerCase()}`
            : null,
      !out && escalated.has(person.userId) ? 'needs a personal reminder' : null,
    ].filter(Boolean)
    const name = info?.name ?? person.name
    const address = addresses.get(person.userId)
    const id = `person:${person.userId}`
    return (
      <OpenableRow
        key={id}
        open={openId === id}
        onToggle={() => toggle(id)}
        // Hidden from screen readers: the name is read from the row's title.
        leading={
          <span aria-hidden="true" className="flex">
            <UserAvatar avatarData={{ name, avatar_url: info?.avatarUrl, avatar_data: info?.avatarData }} alt="" size="md" />
          </span>
        }
        title={name}
        meta={
          <>
          {address && <span className="block break-all">{address}</span>}
          <MetaText
            parts={[
              <>
                {thingsLabel(person.count)}
                {person.overdueCount > 0 && `, ${person.overdueCount}\u00a0past their date`}
              </>,
              ...after,
            ]}
          />
          </>
        }
      >
        {person.todos.map((todo) => {
          const nudgeable = canNudge(person.userId, todo)
          // Somebody else's lateness: named by its day, never in red.
          const when = !todo.due ? null : todo.overdue ? `Was due ${formatDayMonth(todo.due, zone)}` : `Due ${formatDayMonth(todo.due, zone)}`
          return (
            <Row
              key={todo.id}
              title={shownTitle(todo.title)}
              meta={
                when || nudgeable ? <MetaText parts={[when, nudgeable && 'Send a reminder']} /> : undefined
              }
              onClick={nudgeable ? () => startNudge(person.userId, [todo]) : undefined}
              chevron={false}
              trailing={nudgeable ? <Icon name="bell" size={20} className="text-[var(--text-muted)]" /> : undefined}
            />
          )
        })}
        {out && !tripFinished && (
          <div className="inset-line space-y-3 px-4 pb-3 pt-3">
            <p className="text-body text-[var(--text-primary)]">{notJoinedSentence(name.split(' ')[0])}</p>
            <SendTripLink tripId={tripId} name={name.split(' ')[0]} />
          </div>
        )}
        {first && (
          <div className="inset-line px-4 pb-4 pt-3">
            <Button variant="secondary" fullWidth leftIcon={<Icon name="bell" size={20} />} onClick={() => startNudge(person.userId, null)}>
              Send a reminder
            </Button>
          </div>
        )}
      </OpenableRow>
    )
  }

  const itemRow = (item: WaitingOnItem) => {
    const asked = item.userIds.filter((userId) => {
      const todo = waitingOn.byUser.get(userId)?.find((t) => t.id === item.todoIds[userId])
      return !!todo && canNudge(userId, todo)
    })
    const progress = progressLabel(item)
    // Who it is still waiting on, by first name. Not for the organisers' own jobs: any one of them can do those.
    const left = item.group === 'organiser' ? null : leftLabel(item.userIds.map((id) => nameOf(id).split(' ')[0]))
    const parts = [progress, left, item.detail, item.due && !item.overdue ? `due ${formatDayMonth(item.due, zone)}` : null].filter(Boolean)
    const meta = parts.length > 0 ? <MetaText parts={parts} /> : item.userIds.length > 1 ? `${item.userIds.length} people` : nameOf(item.userIds[0])
    const message = groupMessage(
      { kind: item.kind, title: item.shortTitle ?? item.title, entityId: item.entityId },
      { tripName: trip.name, tripId, secrets, receiptNames, repliesOn: trip.confirmation_enabled === true }
    )
    return (
      <OpenableRow
        key={item.id}
        open={openId === item.id}
        onToggle={() => toggle(item.id)}
        title={shownTitle(item.title)}
        meta={meta}
        badge={item.overdue && item.due ? <Badge variant="neutral">{`Was due ${formatDayMonth(item.due, zone)}`}</Badge> : undefined}
      >
        <p className="px-4 pt-3 text-meta text-[var(--text-muted)]">
          {item.unblocks != null && item.userIds.length > 1 ? anyOrganizerLabel(item.userIds.length) : 'Waiting on'}
        </p>
        {item.userIds.map((userId) => {
          const todo = waitingOn.byUser.get(userId)?.find((t) => t.id === item.todoIds[userId])
          const name = nameOf(userId)
          const nudgeable = todo && canNudge(userId, todo)
          return (
            <Row
              key={userId}
              title={name}
              meta={unjoined(userId) || nudgeable ? <MetaText parts={[unjoined(userId) && NOT_JOINED_WORDS, nudgeable && 'Send a reminder']} /> : undefined}
              label={nudgeable ? `Send a reminder to ${name} about this` : undefined}
              onClick={nudgeable ? () => startNudge(userId, [todo]) : undefined}
              chevron={false}
              trailing={nudgeable ? <Icon name="bell" size={20} className="text-[var(--text-muted)]" /> : undefined}
            />
          )
        })}
        {asked.length > 1 && message && (
          <div className="inset-line px-4 pb-3 pt-3">
            <Button
              variant="secondary"
              fullWidth
              leftIcon={<Icon name="bell" size={20} />}
              onClick={() => setEverybody({ itemId: item.entityId, userIds: asked, todoIds: item.todoIds, message })}
            >
              One message to the group
            </Button>
          </div>
        )}
        {item.kind === 'task' && canManageTrip && (
          <div className="px-4 pb-3 pt-1">
            <Button variant="secondary" size="sm" onClick={() => setTodosOpen(true)}>
              Edit to-do
            </Button>
          </div>
        )}
      </OpenableRow>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl
          value={view}
          onChange={(v) => {
            setView(v as WaitingView)
            setOpenId(null)
          }}
          className="[&>button]:min-h-11"
          options={[
            { value: 'person', label: 'By person' },
            { value: 'item', label: 'By item' },
          ]}
        />
        {mayAdd && (
          <Button write size="sm" variant={quietNew ? 'secondary' : 'primary'} leftIcon={<Icon name="add" size={20} />} onClick={() => setTodosOpen(true)} className="shrink-0">
            {NEW_TODO_LABEL}
          </Button>
        )}
      </div>

      {deadlines.length > 0 && (
        <Section level={3} title="Cancellation deadlines">
          <Card noPadding>
            {deadlines.map((b) => (
              <Row key={b.entityId} title={b.label} meta={b.deadline ? formatDeadlineLabel(b.deadline, 'cancellation') : undefined} metaTone="warn" />
            ))}
          </Card>
        </Section>
      )}

      {gaps.length > 0 && (
        <Section level={3} title="To-dos with nobody on them">
          <Card noPadding>
            {gaps.map((g) => (
              <Row
                key={g.actionId}
                title={g.title}
                meta={<MetaText parts={[g.kind === 'up_for_grabs' ? 'Nobody has picked this up yet' : 'Assigned to someone who is no longer on the trip', !g.overdue && g.due ? `due ${formatDayMonth(g.due, zone)}` : null]} />}
                trailing={g.overdue && g.due ? <Badge variant="neutral">{`Was due ${formatDayMonth(g.due, zone)}`}</Badge> : undefined}
                onClick={mayAdd ? () => setTodosOpen(true) : undefined}
              />
            ))}
          </Card>
        </Section>
      )}

      {nothing && gaps.length === 0 && <EmptyState title={WAITING_ON_EMPTY} compact />}

      {/* a trip that is over sends nobody a reminder, so it explains none (triage F9) */}
      {notAsking && !tripFinished && <p className="text-meta text-[var(--text-muted)]">{notAsking}</p>}

      {!nothing && <Card noPadding>{view === 'person' ? waitingOn.byPerson.map(personRow) : waitingOn.byItem.map(itemRow)}</Card>}

      {nudge && (
        <NudgeDraftSheet
          isOpen
          onClose={() => setNudge(null)}
          tripId={tripId}
          targetUserId={nudge.userId}
          targetName={nudge.name}
          blocker={nudge.blocker}
          blockers={nudgeItems}
          total={waitingOn.byUser.get(nudge.userId)?.length}
        />
      )}

      {everybody && (
        <ShareMessageSheet
          title="Message the group"
          secrets={secrets}
          intro={everybodyIntro()}
          message={everybody.message}
          onClose={() => setEverybody(null)}
          onSent={() => {
            for (const userId of everybody.userIds) {
              logActivity({ verb: 'nudge_drafted', entity: { type: 'user', id: userId, label: nameOf(userId) }, metadata: { entity_id: everybody.itemId } })
            }
          }}
        />
      )}

      {todosOpen && <ActionsSheet isOpen onClose={() => setTodosOpen(false)} tripId={tripId} isOrganizer={canManageTrip} />}
    </div>
  )
}

function progressLabel(item: WaitingOnItem): string | null {
  if (item.done === undefined || item.total === undefined) return null
  return item.kind === 'answer' ? `${item.done} of ${item.total} answered` : doneCountLabel(item.done, item.total)
}
