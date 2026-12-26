// @vitest-environment happy-dom
/**
 * Every write that changes a payment, a freeze or a carried balance, and the live update for them, refreshes every query money is read from
 * (review 168 B1: Money kept asking for a payment already marked, because only one of the two copies of the payments was read again).
 */
import { PERMIT } from '../../test/payPermit'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ fail: false }))
const row = vi.hoisted(() => ({ id: 's1', trip_id: 't', from_user_id: 'a', to_user_id: 'b', amount: 5, currency: 'GBP', status: 'confirmed' }))
vi.mock('../supabase', () => ({
  supabase: {
    rpc: async () => (db.fail ? { data: null, error: { message: 'No.' } } : { data: { id: 's1', status: 'marked_paid', inserted: 0 }, error: null }),
    from: () => ({ insert: async () => ({ error: null }) }),
    auth: { getUser: async () => ({ data: { user: { id: 'b' } } }) },
    functions: { invoke: async () => ({ error: null }) },
  },
}))
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'b' } }) }))
vi.mock('./moneyRpc', () => ({
  moneyRpc: async () => {
    if (db.fail) throw new Error('No.')
    return { payment: row, changed: true }
  },
}))

import { queryKeys } from './queryKeys'
import { moneyQueryKeys } from './refreshMoney'
import { recordPaymentAndNotify, useRecordPayment, useRemoveRecordedPayment } from './useRecordPayment'
import {
  confirmReceivedPayment, useAskReceiverAgain, useCreateSettlementCarryover, useFreezeSettlements, useReceiverDisputeReceipt,
  useRemoveDuplicateSettlement, useRetractPayment, useSettleOnBehalf, useUnfreezeSettlements, useUpdateSettlementStatus,
} from './useSettlements'

let client: QueryClient
let asked: string[]
beforeEach(() => {
  db.fail = false
  client = new QueryClient({ defaultOptions: { mutations: { retry: 0, networkMode: 'always' } } })
  asked = []
  vi.spyOn(client, 'invalidateQueries').mockImplementation(async (filters) => void asked.push(JSON.stringify(filters?.queryKey)))
})
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
const missing = () => moneyQueryKeys('t').map((k) => JSON.stringify(k)).filter((k) => !asked.includes(k))

type Write = () => Promise<unknown>
const hook = <V,>(use: () => { mutateAsync: (v: V) => Promise<unknown> }, vars: V): Write => () => renderHook(use, { wrapper }).result.current.mutateAsync(vars)
const WRITES: Array<[string, Write]> = [
  ['mark paid and confirm received', hook(() => useUpdateSettlementStatus('t'), { settlementId: 's1', status: 'confirmed' })],
  ['the assistant’s confirm', () => confirmReceivedPayment(client, 't', 's1')],
  ['record a payment', hook(() => useRecordPayment('t'), { toUserId: 'b', amountMajor: 5, clientId: 'c', gate: PERMIT })],
  ['the assistant’s record', () => recordPaymentAndNotify(client, { tripId: 't', toUserId: 'b', amountMajor: 5, clientId: 'c', gate: PERMIT })],
  ['remove a recorded payment', hook(() => useRemoveRecordedPayment('t'), 's1')],
  ['take one of two off', hook(() => useRemoveDuplicateSettlement('t'), 's1')],
  ['freeze', hook(() => useFreezeSettlements('t'), { snapshot: {}, suggestions: [], knownPaidIds: [] })],
  ['unfreeze', hook(() => useUnfreezeSettlements('t'), undefined as void)],
  ['record on somebody’s behalf', hook(() => useSettleOnBehalf('t'), { settlement: { ...row, status: 'marked_paid' } as never, to: 'confirmed' as const, actorId: 'o', payerName: 'A', receiverName: 'B' })],
  ['it hasn’t arrived', hook(() => useReceiverDisputeReceipt('t'), 's1')],
  ['ask again', hook(() => useAskReceiverAgain('t'), { settlementId: 's1', receiverName: 'B' })],
  ['take it back', hook(() => useRetractPayment('t'), 's1')],
  ['carry a balance over', hook(() => useCreateSettlementCarryover('t'), { source_trip_id: 'u', from_user_id: 'a', to_user_id: 'b', amount: 5, currency: 'GBP' })],
]

describe('every payment write reads all the money again', () => {
  it('names the two copies of the payments, the carried lines, the freeze and the to-dos', () => {
    const keys = moneyQueryKeys('t').map((k) => JSON.stringify(k))
    for (const k of [queryKeys.expenses('t'), queryKeys.settlements('t'), queryKeys.settlementCarryovers('t'), queryKeys.tripDetail('t'), queryKeys.actions('t')]) expect(keys).toContain(JSON.stringify(k))
  })

  it.each(WRITES)('%s', async (_name, write) => {
    await write()
    await vi.waitFor(() => expect(missing()).toEqual([]))
  })

  // refused: what is really saved is read again, so nothing goes on showing as done
  it.each(WRITES.filter(([name]) => name !== 'ask again'))('%s, refused', async (_name, write) => {
    db.fail = true
    await write().catch(() => undefined)
    await vi.waitFor(() => expect(missing()).toEqual([]))
  })

  it('the optimistic patch covers both copies, and a refusal puts both back', async () => {
    const waiting = { ...row, status: 'marked_paid' }
    client.setQueryData(queryKeys.settlements('t'), [waiting])
    client.setQueryData(queryKeys.expenses('t'), { expenses: [], settlements: [waiting] })
    db.fail = true
    const seen: string[] = []
    const stop = client.getQueryCache().subscribe(() => {
      const a = client.getQueryData<(typeof row)[]>(queryKeys.settlements('t'))?.[0]?.status
      const b = client.getQueryData<{ settlements: (typeof row)[] }>(queryKeys.expenses('t'))?.settlements[0]?.status
      seen.push(`${a}/${b}`)
    })
    await hook(() => useUpdateSettlementStatus('t'), { settlementId: 's1', status: 'confirmed' })().catch(() => undefined)
    stop()
    expect(seen).toContain('confirmed/confirmed')
    expect(seen[seen.length - 1]).toBe('marked_paid/marked_paid')
  })
})

// A new write cannot be added elsewhere without its own line above: these functions are only called from the files that are tested here.
describe('the functions that write payments are called only where the refresh is', () => {
  const src = join(__dirname, '..', '..')
  const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) && !/\.test\.|database\.types/.test(name) ? [path] : []
  })
  const WRITERS = /['"](set_payment_status|dispute_payment|record_payment|delete_recorded_payment|remove_duplicate_settlement|freeze_settlements|unfreeze_settlements|add_settlement_carryover)['"]\s*,\s*\{/
  const ALLOWED = ['lib/queries/useSettlements.ts', 'lib/queries/useRecordPayment.ts']

  it('no other file calls one, or writes the payments table itself', () => {
    const offenders = files(src)
      .filter((f) => !ALLOWED.some((a) => f.endsWith(a)))
      .filter((f) => {
        const text = readFileSync(f, 'utf8')
        return WRITERS.test(text) || /from\('settlement(s|_carryovers)'\)\s*\.(insert|update|delete|upsert)/.test(text)
      })
    expect(offenders).toEqual([])
  })
})
