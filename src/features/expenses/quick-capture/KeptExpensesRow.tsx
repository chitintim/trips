import { useEffect, useRef, useState } from 'react'
import { Banner, Button, Card, Icon, Modal, Row } from '../../../components/ui'
import { useAuth } from '../../../hooks/useAuth'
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
 * Everything kept, each with what it is and a way to remove it. Undo stays in the sheet for as long as it is open (a toast is out of the keyboard's
 * reach here, and gone in seconds).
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
  removed: KeptExpense | null
  onOpen: (k: KeptExpense) => void
  onRemove: (k: KeptExpense) => void
  onUndo: () => void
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
      if (removed) undo.current?.querySelector('button')?.focus()
      else if (undone.current) rows.current?.querySelector<HTMLElement>(`[data-kept="${undone.current}"] button`)?.focus()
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
        {removed ? `Removed “${removed.draft.description}” from this phone.` : ''}
      </p>
      {removed && (
        <div ref={undo} className="mb-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              undone.current = removed.clientId
              onUndo()
            }}
          >
            Undo
          </Button>
        </div>
      )}
      <ul ref={rows} className="-mx-[16px]">
        {kept.map((k) => (
          <li key={k.clientId} data-kept={k.clientId} className="row-line">
            <Row
              title={k.draft.description}
              meta={`${keptWords(k.draft, userId, nameOf)} · ${formatDay(k.draft.paymentDate)}`}
              onClick={blocked ? undefined : () => onOpen(k)}
              chevron={false}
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
  const [removed, setRemoved] = useState<KeptExpense | null>(null)
  if (!user || (kept.length === 0 && !opened && !listing)) return null
  const blocked = tripWriteState(trip).moneyLocked

  const remove = (k: KeptExpense) => {
    removeKept(user.id, trip.id, k.clientId)
    setRemoved(k)
  }
  const closeList = () => {
    setListing(false)
    setRemoved(null)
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
          onUndo={() => {
            if (removed) keepExpense(user.id, trip.id, removed.draft, removed.savedAt)
            setRemoved(null)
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
