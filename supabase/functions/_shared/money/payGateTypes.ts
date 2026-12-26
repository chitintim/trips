/**
 * What the gate answers (`payGate`, ./payGate). Types only and no imports: the to-do engine's types name them, and a server test loads those without
 * the app. A twin of this file lives in supabase/functions/_shared/money/.
 */
/** The open question that has somebody's pay-ask on hold (`payGate`, ./payGate): the payments that look the same. */
export interface Hold {
  /** How many look the same, each of `minor`. */
  count: number
  minor: number
  currency: string
  /** Who sent them, and who says how many arrived. */
  from: string
  to: string
  /** One of them has been answered "it hasn't arrived": it is for the sender to take it back or ask again. */
  disputed: boolean
}

export interface PayRow {
  to: string
  /** Minor units of `currency`. */
  minor: number
  currency: string
  /** The frozen list's row; null where no list names it. */
  listedId: string | null
}

declare const permit: unique symbol

/**
 * The gate's "yes". A button that pays, or says somebody has paid, takes one of these: it cannot be written by hand, only got from `payGate`.
 */
export type PayPermit = {
  kind: 'pay'
  rows: PayRow[]
  readonly [permit]: true
}

export type PayGate =
  /** Not everything has been read: nothing is asked and no amount to pay is said. `failed`: a read failed, so say so with "Try again". */
  | { kind: 'unknown'; failed: boolean }
  /** Nothing to pay. */
  | { kind: 'nothing' }
  /** They owe only because of money not yet confirmed: they are asked to confirm it. `senders`: whose payments, one for each. */
  | { kind: 'held'; senders: string[]; disputed: boolean }
  /** An unanswered "one or two?" could change what they pay. */
  | { kind: 'onHold'; hold: Hold; /** It is their own payment. */ own: boolean; /** Who can answer it. */ answeredBy: string }
  | PayPermit
