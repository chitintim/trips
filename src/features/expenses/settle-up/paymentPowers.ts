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
  /** Archived or frozen: nothing recorded by hand is written or removed, and a confirmed payment is not set back. */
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
  /** A confirmed payment set back to waiting. No screen offers it; it is here so that the whole rule is in one place. */
  setBack: boolean
}

export function paymentPowers(viewer: PaymentViewer, payment: PaymentState, trip: PaymentTripState = {}): PaymentPowers {
  const { payer, receiver, organiser, siteAdmin } = viewer
  const manages = organiser || siteAdmin
  // the database's organiser rules: an organiser, or a site admin who is neither side (a side acts as a side)
  const privileged = organiser || (siteAdmin && !payer && !receiver)
  const waiting = payment.status === 'marked_paid'
  const confirmed = payment.status === 'confirmed'
  const locked = !!(trip.moneyLocked || trip.archived)
  return {
    confirmReceived: waiting && receiver,
    recordForPayer: payment.status === 'suggested' && !trip.archived && !payer && privileged,
    confirmForReceiver: waiting && !trip.archived && !payer && !receiver && manages,
    // One recorded by hand is taken back by removing it: that asks for less of an organiser, and a frozen or archived trip refuses it. A listed one goes back
    // to "to pay", which a frozen trip takes from anybody who may, and an archived one only from the two sides and the organisers (offered to the payer alone).
    takeBack: waiting && (payment.byHand ? !locked && (payer || manages) : payer || (!trip.archived && privileged)),
    removeConfirmed: confirmed && !!payment.byHand && !locked && (receiver || manages),
    setBack: confirmed && !locked && (receiver || manages),
  }
}

/** "Record a payment" is for people on the trip, a site admin included only when on it, and not once it is frozen or archived: the database refuses the rest. */
export const mayRecordByHand = (viewerId: string | undefined, onTrip: ReadonlyArray<{ user_id: string; active?: boolean | null }>, trip: PaymentTripState = {}): boolean =>
  !trip.archived && !trip.moneyLocked && onTrip.some((p) => p.user_id === viewerId && p.active !== false)
