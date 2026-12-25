import { useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Card, Icon, Modal, Row, Section } from '../../../components/ui'
import { useAuth } from '../../../hooks/useAuth'
import { useBookings } from '../../../lib/queries/useBookings'
import { useTodos, useWaitingOn } from '../../../lib/queries/useTodos'
import { organiserOnlyTodos } from '../../../lib/todos/computeTodos'
import { tripZone } from '../../../lib/time'
import { cancellationsSoon } from '../lib/useUrgentOrganiserRow'
import { organisingList, type ConsoleViewName, type OrganisingAction } from '../lib/organisingList'
import { useDatesWinner } from '../lib/useDatesWinner'
import { useStageSuggestion } from '../lib/useStageSuggestion'
import { LateMeta } from '../../actions/components/LateMeta'
import { OrganiserCodesRow } from '../../essentials/components/OrganiserCodesRow'
import type { Trip, TripStatus } from '../../../types'

export interface OrganisingSectionProps {
  trip: Trip
  effectiveStage: TripStatus
  readOnly: boolean
  onOpenConsole: (view?: ConsoleViewName) => void
  /** Rows "Where you stand" stands for, or that "Set up the trip" covers: left out here. */
  omit?: ReadonlyArray<string>
  /** "Add door codes and Wi-Fi", for an active organiser while "Good to have" is not on their Today yet. */
  codes?: boolean
}

/** A change to the trip asks first: one filled button and "Not now". */
function ConfirmSheet({ title, confirm, pending, onConfirm, onNotNow, onClose, children }: {
  title: string
  confirm: string
  pending: boolean
  onConfirm: () => void
  onNotNow: () => void
  onClose: () => void
  children: ReactNode
}) {
  return (
    <Modal isOpen onClose={onClose} title={title} size="sm">
      <div className="space-y-4">
        <div className="text-body text-[var(--text-primary)]">{children}</div>
        <div className="space-y-2">
          <Button write fullWidth isLoading={pending} onClick={onConfirm}>
            {confirm}
          </Button>
          <Button fullWidth variant="quiet" disabled={pending} onClick={onNotNow}>
            Not now
          </Button>
        </div>
      </div>
    </Modal>
  )
}

export function OrganisingSection({ trip, effectiveStage, readOnly, onOpenConsole, omit = [], codes = false }: OrganisingSectionProps) {
  const navigate = useNavigate()
  const { user } = useAuth()
  const { todos } = useTodos(trip.id)
  const { waitingOn } = useWaitingOn(trip.id)
  const { data: bookings = [] } = useBookings(trip.id)
  const winner = useDatesWinner(trip)
  const stage = useStageSuggestion(trip, effectiveStage)
  const [sheet, setSheet] = useState<'dates' | 'stage' | null>(null)

  const mine = organiserOnlyTodos(todos)
  // Shown when somebody else still owes something of their own; the number is the board's list, so the row and what it opens agree.
  const listed = waitingOn?.byPerson ?? []
  const othersOwe = listed.some((p) => p.userId !== user?.id && p.todos.some((t) => t.group === 'personal'))
  const rows = organisingList({
    deadlines: cancellationsSoon(trip, bookings),
    todos: mine,
    winningDates: winner?.dates ?? null,
    stage: stage?.suggestion ?? null,
    waitingPeople: othersOwe ? listed.length : 0,
    readOnly,
    zone: tripZone(trip),
  }).filter((r) => !omit.includes(r.id))

  const run = (action: OrganisingAction) => {
    if (action.type === 'console') onOpenConsole(action.view)
    else if (action.type === 'link') navigate({ search: action.link }, { replace: true })
    else setSheet(action.type)
  }
  const close = () => setSheet(null)

  return (
    <Section title="Organising">
      <Card noPadding>
        {rows.map((row) => (
          <Row
            key={row.id}
            leading={<Icon name={row.icon} />}
            title={row.title}
            // An organiser's late job is one any organiser can do: its words are not in the colour that means "you".
            meta={row.tone === 'danger' && row.meta ? <LateMeta text={row.meta} own={false} /> : row.meta}
            metaTone={row.tone === 'danger' ? 'muted' : row.tone}
            onClick={() => run(row.action)}
            aria-haspopup={row.action.type === 'link' ? undefined : 'dialog'}
          />
        ))}
        {codes && <OrganiserCodesRow trip={trip} />}
      </Card>
      {sheet === 'dates' && winner && (
        <ConfirmSheet
          title="Set the trip dates?"
          confirm="Set dates"
          pending={winner.pending}
          onConfirm={async () => {
            if (await winner.apply()) close()
          }}
          onNotNow={close}
          onClose={close}
        >
          <p>
            The trip will run <span className="font-semibold">{winner.dates}</span>
            {winner.votes > 0 ? ` (${winner.votes} ${winner.votes === 1 ? 'answer' : 'answers'}).` : '. Nobody answered, so this is the earliest choice.'}
          </p>
        </ConfirmSheet>
      )}
      {sheet === 'stage' && stage && (
        <ConfirmSheet
          title={stage.suggestion.title}
          confirm={stage.suggestion.kind !== 'sync' ? 'Move it on' : stage.suggestion.to === 'trip_completed' ? 'Mark finished' : 'Save status'}
          pending={stage.pending}
          onConfirm={async () => {
            if (await stage.apply()) close()
          }}
          onNotNow={() => {
            stage.dismiss()
            close()
          }}
          onClose={close}
        >
          <p>{stage.suggestion.detail}</p>
        </ConfirmSheet>
      )}
    </Section>
  )
}
