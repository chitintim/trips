import { useState } from 'react'
import { Button, Card, Icon, Modal, Row, useToast } from '../../../components/ui'
import { useAuth } from '../../../hooks/useAuth'
import { useExpenses } from '../../../lib/queries/useExpenses'
import { useParticipants } from '../../../lib/queries/useTrip'
import { formatDay } from '../../../lib/time/format'
import { ExpenseEditorWizard } from '../editor/ExpenseEditorWizard'
import { draftAmountMajor } from '../editor/expenseFormLogic'
import { formatMoney } from '../lib/formatMoney'
import { keepExpense, removeKept, useKeptExpenses, type KeptExpense } from '../lib/keptExpenses'
import type { Trip } from '../../../types'

/** The form, filled in with what was kept. Read only when one is opened. */
function KeptEditor({ trip, kept, userId, onClose }: { trip: Trip; kept: KeptExpense; userId: string; onClose: () => void }) {
  const { data: participants = [] } = useParticipants(trip.id)
  const { data } = useExpenses(trip.id)
  return <ExpenseEditorWizard key={kept.clientId} isOpen onClose={onClose} trip={trip} participants={participants} allExpenses={data?.expenses ?? []} draftOwnerId={userId} kept={kept.draft} />
}

/** "1 expense on this phone, not added yet": opens it to check and add. Draws nothing when there is none. */
export function KeptExpensesRow({ trip }: { trip: Trip }) {
  const { user } = useAuth()
  const { showToast } = useToast()
  const kept = useKeptExpenses(user?.id, trip.id)
  const [listing, setListing] = useState(false)
  const [opened, setOpened] = useState<KeptExpense | null>(null)
  if (!user || (kept.length === 0 && !opened)) return null

  const remove = (k: KeptExpense) => {
    removeKept(user.id, trip.id, k.clientId)
    if (kept.length === 1) setListing(false)
    showToast({ type: 'info', message: 'Removed from this phone', duration: 8000, action: { label: 'Undo', onClick: () => void keepExpense(user.id, trip.id, k.draft, k.savedAt) } })
  }

  return (
    <>
      {kept.length > 0 && (
        <Card noPadding>
          <Row
            leading={<Icon name="receipt" />}
            title={`${kept.length} ${kept.length === 1 ? 'expense' : 'expenses'} on this phone, not added yet`}
            meta="Only you can see them. Tap to check and add."
            onClick={() => (kept.length === 1 ? setOpened(kept[0]!) : setListing(true))}
          />
        </Card>
      )}
      {listing && (
        <Modal isOpen onClose={() => setListing(false)} title="Not added yet" size="sm">
          <ul className="-mx-4">
            {kept.map((k) => (
              <li key={k.clientId} className="row-line">
                <Row
                  title={k.draft.description}
                  meta={`${formatMoney(draftAmountMajor(k.draft), k.draft.currency)} · ${formatDay(k.draft.paymentDate)}`}
                  onClick={() => {
                    setListing(false)
                    setOpened(k)
                  }}
                  chevron={false}
                  action={
                    <Button variant="quiet" size="sm" aria-label={`Remove ${k.draft.description}`} onClick={() => remove(k)}>
                      Remove
                    </Button>
                  }
                />
              </li>
            ))}
          </ul>
        </Modal>
      )}
      {opened && <KeptEditor trip={trip} kept={opened} userId={user.id} onClose={() => setOpened(null)} />}
    </>
  )
}
