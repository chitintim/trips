/** A suggestion that removes an expense (or its Undo) goes through delete_expense: no money table is written directly (20261223160000 refuses that). */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const rpcCalls: Array<{ fn: string; args: unknown }> = []
const writes: string[] = []
let found: { id: string } | null = { id: 'e1' }

vi.mock('../../../lib/supabase', () => {
  const chain = (table: string) => {
    const self = {
      select: () => self,
      eq: () => self,
      maybeSingle: async () => ({ data: found, error: null }),
      delete: () => {
        writes.push(table)
        return self
      },
    }
    return self
  }
  return {
    supabase: {
      from: chain,
      rpc: async (fn: string, args: unknown) => {
        rpcCalls.push({ fn, args })
        return { data: { deleted: true }, error: null }
      },
    },
  }
})

import { applyAction, undoCreatedEntity } from './applyProposal'

const ctx = { tripId: 't1', userId: 'u1', baseCurrency: 'GBP' }
const remove = { type: 'delete_request', entity_type: 'expense', entity_id: 'e1' } as unknown as Parameters<typeof applyAction>[0]

beforeEach(() => {
  rpcCalls.length = 0
  writes.length = 0
  found = { id: 'e1' }
})

describe('expense removal from a suggestion', () => {
  it('a delete suggestion calls delete_expense', async () => {
    await applyAction(remove, ctx)
    expect(rpcCalls).toEqual([{ fn: 'delete_expense', args: { p_expense_id: 'e1' } }])
    expect(writes).toEqual([])
  })

  it('refuses an expense that is not on this trip', async () => {
    found = null
    await expect(applyAction(remove, ctx)).rejects.toThrow()
    expect(rpcCalls).toEqual([])
  })

  it('Undo of an added expense calls delete_expense', async () => {
    await undoCreatedEntity({ table: 'expenses', id: 'e9' })
    expect(rpcCalls).toEqual([{ fn: 'delete_expense', args: { p_expense_id: 'e9' } }])
    expect(writes).toEqual([])
  })
})
