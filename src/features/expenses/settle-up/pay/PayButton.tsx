// one-primary: two wrappers around one Button, neither filled by itself: whoever draws it chooses the variant
import { Button } from '../../../../components/ui'
import type { ComponentProps } from 'react'
import type { MayRecord, PayPermit } from '../../../../lib/money/payGate'

type ButtonProps = ComponentProps<typeof Button>

/**
 * A button that asks somebody to pay, or says they have. It cannot be built without the gate's answer (`payGate`): `permit` for one that sends them
 * to pay, `permit` or the gate's "nothing" for one that writes down money already sent. So none can be drawn for somebody held or on hold.
 */
export function PayButton({ permit: _permit, ...props }: ButtonProps & { permit: PayPermit }) {
  return <Button {...props} />
}

/** "Yes, mark as paid": writes down money the person says has gone. */
export function RecordSentButton({ may: _may, ...props }: ButtonProps & { may: MayRecord }) {
  return <Button {...props} />
}
