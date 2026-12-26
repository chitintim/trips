/** A real "yes" from the gate, for tests that draw a pay button on its own: there is no other way to make one. */
import { payGate, type PayPermit } from '../lib/money/payGate'

export function permitFor(me: string, to: string, listedId: string): PayPermit {
  const gate = payGate(
    { expenses: [], settlements: [{ id: listedId, trip_id: 't', from_user_id: me, to_user_id: to, amount: 10, currency: 'GBP', status: 'suggested' }] as never, participantIds: [me, to], baseCurrency: 'GBP', frozen: true },
    me
  )
  if (gate.kind !== 'pay') throw new Error(`no permit: ${gate.kind}`)
  return gate
}

export const PERMIT = permitFor('me', 'sam', 'listed')

/** For the to-do engine's own tests, whose snapshots are written by hand: the gate's "yes" for whoever is looked up. */
export const EVERYBODY_ASKED: Readonly<Record<string, PayPermit>> = new Proxy({} as Record<string, PayPermit>, { get: () => PERMIT })
