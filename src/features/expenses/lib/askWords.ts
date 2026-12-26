/**
 * The app's sentences that invite somebody to pay. Each takes the gate's answer (`payGate`), so none can be written about somebody who may not be
 * asked: there is nothing to pass. (The to-dos' words are lib/todos/copy, the emails' auto-chase/chaseCopy, and they take it the same way.)
 */
import type { MayRecord, PayPermit } from '../../../lib/money/payGate'

/** Beside a line that is not to be paid yet. */
export const ON_HOLD_LINE = 'On hold while a payment is checked'

export const payNowNote = (_permit: PayPermit) => 'You can pay now. If expenses change later, only the difference is left.'
export const payNowLine = (_permit: PayPermit, stands: string) => `${stands}. You can pay now, and if expenses change later, only the difference is left.`
export const finalPayLine = (_permit: PayPermit, stands: string) => `${stands}. The amounts are final, so pay when you’re ready.`
export const settleFirst = (_permit: PayPermit) => 'Settle up first.'
export const fromListNote = (_permit: PayPermit, amount: string) => `You still have ${amount} to pay from the list in Settle up.`
/** On a finished trip; also said to somebody owed money, never to somebody held or on hold. */
export const settleWhileLine = (_may: MayRecord) => 'The trip is over. Settle up while everyone remembers.'
