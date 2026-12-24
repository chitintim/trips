import { useState } from 'react'
import { IconButton, Modal, Row } from '../../../components/ui'
import type { OnBehalfAction } from './settleOnBehalf'

interface OnBehalfMenuProps {
  /** "Alex to Sam", for the button's accessible name. */
  paymentLabel: string
  actions: OnBehalfAction[]
  disabled?: boolean
  onSelect: (action: OnBehalfAction) => void
}

/** The "more" button on a payment row: a sheet with the organiser's "settle on their behalf" actions. */
export function OnBehalfMenu({ paymentLabel, actions, disabled, onSelect }: OnBehalfMenuProps) {
  const [open, setOpen] = useState(false)

  if (actions.length === 0) return null

  return (
    <>
      <IconButton icon="more" label={`More actions for ${paymentLabel}`} aria-haspopup="dialog" aria-expanded={open} disabled={disabled} onClick={() => setOpen(true)} />
      <Modal isOpen={open} onClose={() => setOpen(false)} title={paymentLabel} size="sm">
        <div className="-mx-[16px]">
          {actions.map((a) => (
            <Row
              key={a.kind}
              title={a.label}
              chevron={false}
              onClick={() => {
                setOpen(false)
                onSelect(a)
              }}
            />
          ))}
        </div>
      </Modal>
    </>
  )
}
