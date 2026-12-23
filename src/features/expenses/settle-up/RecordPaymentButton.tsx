import { useState } from 'react'
import { Button } from '../../../components/ui'
import { RecordPaymentSheet } from './RecordPaymentSheet'

export interface RecordPaymentButtonProps {
  tripId: string
  baseCurrency: string
  frozen: boolean
  presetOtherUserId?: string
  variant?: 'primary' | 'secondary' | 'ghost'
  className?: string
}

/** The one entry point for "Record a payment": a real button (44 px high), its own sheet. Used on Settle up; drop it anywhere that has the trip. */
export function RecordPaymentButton({ tripId, baseCurrency, frozen, presetOtherUserId, variant = 'secondary', className }: RecordPaymentButtonProps) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button write variant={variant} size="md" className={className} onClick={() => setOpen(true)}>
        Record a payment
      </Button>
      <RecordPaymentSheet isOpen={open} onClose={() => setOpen(false)} tripId={tripId} baseCurrency={baseCurrency} frozen={frozen} presetOtherUserId={presetOtherUserId} />
    </>
  )
}
