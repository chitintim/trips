import { useEffect, useRef, useState } from 'react'
import { Banner, Button, Card, Icon, Modal, Row } from '../../../components/ui'
import { MetaText } from '../../../components/ui/MetaText'
import { useAuth } from '../../../hooks/useAuth'
import { isSafariTab } from '../../../lib/offline/phone'
import { useExpenses } from '../../../lib/queries/useExpenses'
import { useAllParticipants, useParticipants } from '../../../lib/queries/useTrip'
import { formatDay } from '../../../lib/time/format'
import { tripWriteState } from '../../trip-lifecycle/lib/tripWritable'
import { LazyExpenseEditor } from '../editor/LazyExpenseEditor'
import { keepExpense, removeKept, useKeptExpenses, type KeptExpense } from '../lib/keptExpenses'
import { KEPT_BLOCKED } from './keptBlocked'
import { keptWords } from './keptWords'
import type { Trip } from '../../../types'

/** The form, filled in with what was kept. Read only when one is opened. */
function KeptEditor({ trip, kept, userId, onClose, onRemove }: { trip: Trip; kept: KeptExpense; userId: string; onClose: () => void; onRemove: () => void }) {
  const { data: participants = [] } = useParticipants(trip.id)
  const { data } = useExpenses(trip.id)
  return <LazyExpenseEditor key={kept.clientId} isOpen onClose={onClose} trip={trip} participants={participants} allExpenses={data?.expenses ?? []} draftOwnerId={userId} kept={kept.draft} onRemoveKept={onRemove} />
}

/**
 * Everything kept, each with what it is and a way to remove it. Every removal keeps its own Undo in the sheet for as long as it is open (a toast is
 * out of the keyboard's reach here, and gone in seconds).
 */
function KeptList({
  trip,
  userId,
  kept,
  removed,
  onOpen,
  onRemove,
  onUndo,
  onClose,
}: {
  trip: Trip
  userId: string
  kept: KeptExpense[]
  /** Removed since the sheet opened, the latest first. */
  removed: KeptExpense[]
  onOpen: (k: KeptExpense) => void
  onRemove: (k: KeptExpense) => void
  onUndo: (k: KeptExpense) => void
  onClose: () => void
}) {
  const { data: everyone = [] } = useAllParticipants(trip.id)
  const nameOf = (id: string) => everyone.find((p) => p.user_id === id)?.user.full_name || 'someone'
  const blocked = tripWriteState(trip).moneyLocked
  const undo = useRef<HTMLDivElement>(null)
  const rows = useRef<HTMLUListElement>(null)
  const undone = useRef<string | null>(null)

  // After "Remove" the row is gone: the focus goes to its Undo. After "Undo", to the row that came back.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const back = undone.current
      undone.current = null
      if (back) rows.current?.querySelector<HTMLElement>(`[data-kept="${back}"] button`)?.focus()
      else undo.current?.querySelector('button')?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [removed])

  return (
    <Modal isOpen onClose={onClose} title="Not added yet" size="sm">
      {blocked && kept.length > 0 && (
        <Banner tone="warn" role="status" className="mb-3">
          {KEPT_BLOCKED[blocked]}
        </Banner>
      )}
      <p role="status" className="text-body text-[var(--text-primary)]">
        {removed[0] ? `Removed “${removed[0].draft.description}” from this phone.` : ''}
      </p>
      <div ref={undo} className="empty:hidden">
        {removed.map((k, i) => (
          <div key={k.clientId} className="mb-2">
            {/* The latest is said by the line above; an earlier one is written out beside its own Undo. */}
            {i > 0 && <p className="text-body text-[var(--text-primary)]">Removed “{k.draft.description}” from this phone.</p>}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                undone.current = k.clientId
                onUndo(k)
              }}
            >
              Undo
            </Button>
          </div>
        ))}
      </div>
      <ul ref={rows} className="-mx-[16px]">
        {kept.map((k) => (
          <li key={k.clientId} data-kept={k.clientId} className="row-line">
            <Row
              title={k.draft.description}
              meta={
                <>
                  <span className="block"><MetaText text={`${keptWords(k.draft, userId, nameOf)} · ${formatDay(k.draft.paymentDate)}`} /></span>
                  {/* the row opens it to finish: said, so that "Remove" is not the only thing that looks tappable (triage F4) */}
                  {!blocked && <span className="block text-[var(--action)]">Check and add</span>}
                </>
              }
              onClick={blocked ? undefined : () => onOpen(k)}
              chevron={!blocked}
              action={
                <Button variant="danger-quiet" size="sm" aria-label={`Remove ${k.draft.description}`} onClick={() => onRemove(k)}>
                  Remove
                </Button>
              }
            />
          </li>
        ))}
      </ul>
    </Modal>
  )
}

/** "1 expense on this phone, not added yet": opens it to check and add. Draws nothing when there is none. */
export function KeptExpensesRow({ trip }: { trip: Trip }) {
  const { user } = useAuth()
  const kept = useKeptExpenses(user?.id, trip.id)
  const [listing, setListing] = useState(false)
  const [opened, setOpened] = useState<KeptExpense | null>(null)
  const [removed, setRemoved] = useState<KeptExpense[]>([])
  if (!user || (kept.length === 0 && !opened && !listing)) return null
  const blocked = tripWriteState(trip).moneyLocked

  const remove = (k: KeptExpense) => {
    removeKept(user.id, trip.id, k.clientId)
    setRemoved((before) => [k, ...before])
  }
  const closeList = () => {
    setListing(false)
    setRemoved([])
  }

  return (
    <>
      {kept.length > 0 && (
        <Card noPadding>
          <Row
            leading={<Icon name="receipt" />}
            title={`${kept.length} ${kept.length === 1 ? 'expense' : 'expenses'} on this phone, not added yet`}
            meta={
              blocked === 'frozen'
                ? 'Balances are frozen, so nothing can be added now. Tap to see or remove.'
                : blocked === 'archived'
                  ? 'This trip is archived, so nothing can be added. Tap to see or remove.'
                  : 'Only you can see them. Tap to check and add.'
            }
            onClick={() => (kept.length === 1 && !blocked ? setOpened(kept[0]!) : setListing(true))}
          />
          {/* Said here and nowhere else: a Safari tab is the one place where what is waiting can be cleared by not coming back. */}
          {/* A freeze ends, and what is waiting is still to be added then: only an archived trip says nothing. */}
          {blocked !== 'archived' && isSafariTab() && (
            <p className="px-[16px] pb-3 text-meta text-[var(--text-secondary)]">
              {blocked === 'frozen'
                ? `You can add ${kept.length === 1 ? 'it' : 'them'} after an organiser unfreezes balances. Safari may clear ${kept.length === 1 ? 'it' : 'them'} if you don't open Trips for about a week.`
                : `Safari may clear ${kept.length === 1 ? 'it' : 'them'} if you don't open Trips for about a week, so add ${kept.length === 1 ? 'it' : 'them'} when you have signal.`}
            </p>
          )}
        </Card>
      )}
      {listing && (
        <KeptList
          trip={trip}
          userId={user.id}
          kept={kept}
          removed={removed}
          onOpen={(k) => {
            closeList()
            setOpened(k)
          }}
          onRemove={remove}
          onUndo={(k) => {
            keepExpense(user.id, trip.id, k.draft, k.savedAt)
            setRemoved((before) => before.filter((r) => r.clientId !== k.clientId))
          }}
          onClose={closeList}
        />
      )}
      {opened && (
        <KeptEditor
          trip={trip}
          kept={opened}
          userId={user.id}
          onClose={() => setOpened(null)}
          onRemove={() => {
            setOpened(null)
            remove(opened)
            setListing(true)
          }}
        />
      )}
    </>
  )
}
