import { describe, it, expect, vi, beforeEach } from 'vitest'

const rpc = vi.fn()
vi.mock('../../../lib/supabase', () => ({ supabase: { rpc: (fn: string, args: unknown) => rpc(fn, args) } }))
vi.mock('../../../lib/reportError', () => ({ reportError: vi.fn() }))

import { claimProposalAction, readAppliedEntries, recordProposalCreated, releaseProposalAction } from './proposalClaims'

beforeEach(() => rpc.mockReset())

describe('readAppliedEntries', () => {
  it('reads keys with and without a created id, tolerates plain strings, and ignores anything else', () => {
    expect(readAppliedEntries([{ key: 'a', at: 'T', created_id: 'id-1' }, { key: 'b' }, 'c', 5, null, { nokey: true }])).toEqual([
      { key: 'a', createdId: 'id-1' },
      { key: 'b', createdId: null },
      { key: 'c', createdId: null },
    ])
    expect(readAppliedEntries(null)).toEqual([])
    expect(readAppliedEntries({ key: 'a' })).toEqual([])
    expect(readAppliedEntries(undefined)).toEqual([])
  })
})

describe('claimProposalAction', () => {
  it('true -> claimed, false -> already, with the exact rpc arguments', async () => {
    rpc.mockResolvedValueOnce({ data: true, error: null })
    expect(await claimProposalAction('p1', 'k1')).toBe('claimed')
    expect(rpc).toHaveBeenCalledWith('claim_proposal_action', { p_proposal_id: 'p1', p_key: 'k1' })
    rpc.mockResolvedValueOnce({ data: false, error: null })
    expect(await claimProposalAction('p1', 'k1')).toBe('already')
  })

  it('a server without the function yet (migration not applied) is "unavailable", not an error', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'Could not find the function public.claim_proposal_action(p_key, p_proposal_id) in the schema cache' } })
    expect(await claimProposalAction('p1', 'k1')).toBe('unavailable')
  })

  it('any other failure (not allowed, no network) is thrown with the server\'s words, so nothing is written', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'Only the person who asked for this, or an organiser, can approve it.' } })
    await expect(claimProposalAction('p1', 'k1')).rejects.toThrow('Only the person who asked for this')
  })
})

describe('release and record', () => {
  it('call their functions and never throw', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'boom' } })
    await expect(releaseProposalAction('p1', 'k1')).resolves.toBeUndefined()
    await expect(recordProposalCreated('p1', 'k1', 'id-9')).resolves.toBeUndefined()
    expect(rpc).toHaveBeenCalledWith('release_proposal_action', { p_proposal_id: 'p1', p_key: 'k1' })
    expect(rpc).toHaveBeenCalledWith('record_proposal_created', { p_proposal_id: 'p1', p_key: 'k1', p_created_id: 'id-9' })
  })
})
