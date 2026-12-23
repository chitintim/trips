// one-primary: the row has no filled button; each sheet has its own one
import { useState } from 'react'
import { Icon, Row } from '../../../components/ui'
import { useEssentials, type Essential } from '../../../lib/queries/useEssentials'
import { useTripToday } from '../../../lib/time'
import { codesRowLine } from '../lib/codesWords'
import { CodeEditor, CodesSheet } from './codes'
import type { Trip } from '../../../types'

/** Before "Good to have" is on Today, an organiser enters the door code and Wi-Fi here (Organising). Draws nothing while the server has no codes. */
export function OrganiserCodesRow({ trip }: { trip: Trip }) {
  const essentials = useEssentials(trip.id)
  const today = useTripToday(trip as unknown as { time_zone?: string | null })
  const [open, setOpen] = useState(false)
  /** `null` = closed; `{ item: null }` = a new one. */
  const [editing, setEditing] = useState<{ item: Essential | null } | null>(null)
  if (!essentials.available) return null
  return (
    <>
      <Row leading={<Icon name="lock" />} title="Add door codes and Wi-Fi" meta={codesRowLine(trip, today)} aria-haspopup="dialog" onClick={() => setOpen(true)} />
      {open && <CodesSheet items={essentials.items} onClose={() => setOpen(false)} onEdit={(item) => setEditing({ item })} onAdd={() => setEditing({ item: null })} />}
      {editing && <CodeEditor trip={trip} essentials={essentials} editing={editing.item} onClose={() => setEditing(null)} />}
    </>
  )
}
