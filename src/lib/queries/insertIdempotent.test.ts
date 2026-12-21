import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../supabase', async () => (await import('../../test/supabaseMock')).supabaseModule())
import { supabaseMock, resetSupabaseMock } from '../../test/supabaseMock'
import { deleteChecked, insertIdempotent, isOptimisticId, isPrimaryKeyClash, updateChecked } from './insertIdempotent'

const pkClash = { code: '23505', message: 'duplicate key value violates unique constraint "trip_notes_pkey"', details: 'Key (id)=(abc) already exists.' }
const otherClash = { code: '23505', message: 'duplicate key value violates unique constraint "trip_notes_dedupe_key"', details: 'Key (dedupe_key)=(x) already exists.' }

/** A chain that answers the way supabase-js does: every builder method returns the chain, and awaiting it (or .single()/.maybeSingle()) gives the queued answer. */
function chain(answer: { data?: unknown; error?: unknown }) {
  const c: Record<string, unknown> = {}
  for (const m of ['insert', 'select', 'update', 'delete', 'eq']) c[m] = vi.fn(() => c)
  c.single = vi.fn(async () => answer)
  c.maybeSingle = vi.fn(async () => answer)
  c.then = (res: (v: unknown) => unknown) => Promise.resolve(answer).then(res)
  return c
}

beforeEach(() => resetSupabaseMock())

describe('isPrimaryKeyClash', () => {
  it('is true only for a 23505 on the primary key', () => {
    expect(isPrimaryKeyClash(pkClash)).toBe(true)
    expect(isPrimaryKeyClash(otherClash)).toBe(false)
    expect(isPrimaryKeyClash({ code: '42501', message: 'denied' })).toBe(false)
    expect(isPrimaryKeyClash(null)).toBe(false)
  })
})

describe('insertIdempotent', () => {
  it('inserts the row with the id it was given', async () => {
    const c = chain({ error: null })
    supabaseMock.from.mockReturnValue(c)
    const r = await insertIdempotent('trip_notes', { id: 'n1', content: 'hi' })
    expect(r).toEqual({ id: 'n1', replayed: false, row: null })
    expect(c.insert).toHaveBeenCalledWith({ id: 'n1', content: 'hi' })
  })

  it('treats a clash on the primary key as "already saved"', async () => {
    supabaseMock.from.mockReturnValue(chain({ error: pkClash }))
    expect(await insertIdempotent('trip_notes', { id: 'n1' })).toEqual({ id: 'n1', replayed: true, row: null })
  })

  it('still throws for any other unique clash and for other errors', async () => {
    supabaseMock.from.mockReturnValue(chain({ error: otherClash }))
    await expect(insertIdempotent('trip_notes', { id: 'n1' })).rejects.toThrow(/duplicate key/)
    supabaseMock.from.mockReturnValue(chain({ error: { code: '42501', message: 'permission denied' } }))
    await expect(insertIdempotent('trip_notes', { id: 'n1' })).rejects.toThrow(/permission denied/)
  })

  it('returns the stored row on request, and reads the existing one back after a replay', async () => {
    supabaseMock.from.mockReturnValueOnce(chain({ data: { id: 'n1', content: 'hi' }, error: null }))
    expect((await insertIdempotent('trip_notes', { id: 'n1', content: 'hi' }, { returning: 'row' })).row).toEqual({ id: 'n1', content: 'hi' })
    supabaseMock.from.mockReturnValueOnce(chain({ data: null, error: pkClash })).mockReturnValueOnce(chain({ data: { id: 'n1', content: 'first' }, error: null }))
    const again = await insertIdempotent('trip_notes', { id: 'n1', content: 'second' }, { returning: 'row' })
    expect(again).toEqual({ id: 'n1', replayed: true, row: { id: 'n1', content: 'first' } })
  })
})

describe('updateChecked / deleteChecked', () => {
  it('update succeeds when a row changed and throws the plain message when none did', async () => {
    supabaseMock.from.mockReturnValue(chain({ data: [{ id: 'a' }], error: null }))
    await expect(updateChecked('trip_notes', 'a', { content: 'x' }, 'nope')).resolves.toBeUndefined()
    supabaseMock.from.mockReturnValue(chain({ data: [], error: null }))
    await expect(updateChecked('trip_notes', 'a', { content: 'x' }, 'nope')).rejects.toThrow('nope')
  })

  it('delete throws when nothing was removed, and refuses a placeholder id without calling the database', async () => {
    supabaseMock.from.mockReturnValue(chain({ data: [], error: null }))
    await expect(deleteChecked('trip_notes', 'a', 'gone')).rejects.toThrow('gone')
    supabaseMock.from.mockClear()
    await expect(deleteChecked('trip_notes', 'optimistic-123', 'gone')).rejects.toThrow(/still being saved/)
    expect(supabaseMock.from).not.toHaveBeenCalled()
  })

  it('knows a placeholder id', () => {
    expect(isOptimisticId('optimistic-1700000000')).toBe(true)
    expect(isOptimisticId('0b6d1d2e-0000-4000-8000-000000000000')).toBe(false)
    expect(isOptimisticId(null)).toBe(false)
  })
})
