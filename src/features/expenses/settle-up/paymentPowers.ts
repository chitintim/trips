/**
 * Who Settle up offers which payment action to: the one place that says it, so a change to the database's rule is made once here.
 * The rule itself is the database's (set_payment_status, guard_settlement_party_update, delete_recorded_payment, record_payment).
 * `payer` and `receiver` are the sides of the payment; `organiser` and `siteAdmin` are the viewer's own.
 */
export interface PaymentViewer {
  payer: boolean
  receiver: boolean
  organiser: boolean
  siteAdmin: boolean
}

export interface PaymentState {
  status: string
  /** Recorded with "Record a payment": there is no listed payment to go back to. */
  byHand?: boolean
}

export interface PaymentTripState {
  archived?: boolean
  /** Archived or frozen: nothing recorded by hand is removed. */
  moneyLocked?: boolean
}

export interface PaymentPowers {
  /** The receiver's own "Confirm received". */
  confirmReceived: boolean
  /** "Record as paid" and "Record as paid and received", on somebody's behalf. */
  recordForPayer: boolean
  /** "Confirm received on <receiver>'s behalf". */
  confirmForReceiver: boolean
  /** A waiting payment taken back, or removed where it was recorded by hand. */
  takeBack: boolean
  /** "Remove this payment" on a confirmed one recorded by hand. */
  removeConfirmed: boolean
}

export function paymentPowers(viewer: PaymentViewer, payment: PaymentState, trip: PaymentTripState = {}): PaymentPowers {
  const { payer, receiver, organiser, siteAdmin } = viewer
  const manages = organiser || siteAdmin
  // the database's organiser rules: an organiser, or a site admin who is neither side (a side acts as a side)
  const privileged = organiser || (siteAdmin && !payer && !receiver)
  const waiting = payment.status === 'marked_paid'
  return {
    confirmReceived: waiting && receiver,
    recordForPayer: payment.status === 'suggested' && !trip.archived && !payer && privileged,
    confirmForReceiver: waiting && !trip.archived && !payer && !receiver && manages,
    // removing one recorded by hand asks for less than taking a listed one back
    takeBack: waiting && (payer || (!trip.archived && (payment.byHand ? manages : privileged))),
    removeConfirmed: payment.status === 'confirmed' && !!payment.byHand && !trip.moneyLocked && (receiver || manages),
  }
}

/** "Record a payment" is for people on the trip: the database refuses everybody else, a site admin included. */
export const mayRecordByHand = (viewerId: string | undefined, onTrip: ReadonlyArray<{ user_id: string; active?: boolean | null }>): boolean =>
  onTrip.some((p) => p.user_id === viewerId && p.active !== false)
