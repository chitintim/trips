// @vitest-environment happy-dom
import { createElement, type ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useGroupUpdate } from './useGroupUpdate'
import { useEmailChoices } from './useEmailChoices'

const db = vi.hoisted(() => ({
  table: { error: null as { code: string } | null },
  row: { data: null as unknown, error: null as { code: string } | null },
  rpc: vi.fn(),
}))
// your own row comes from get_my_profile; every other function is the test's own
vi.mock('../callRpc', () => ({
  callRpc: (fn: string, args: unknown) =>
    fn === 'get_my_profile' ? Promise.resolve(db.row.error ? { data: null, error: db.row.error } : { data: db.row.data ? [{ id: 'u1', ...(db.row.data as object) }] : [], error: null }) : db.rpc(fn, args),
}))
vi.mock('../supabase', () => ({
  supabase: {
    from: (name: string) => ({
      select: () => ({
        eq: () => ({
          limit: () => Promise.resolve(name === 'trip_updates' ? db.table : { error: null }),
          maybeSingle: () => Promise.resolve(db.row),
        }),
      }),
    }),
  },
}))

const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client: new QueryClient() }, children)

beforeEach(() => {
  db.table = { error: null }
  db.row = { data: null, error: null }
  db.rpc.mockReset()
})

describe('useGroupUpdate', () => {
  it('offers nothing, and asks nothing more, where the table cannot be read', async () => {
    db.table = { error: { code: 'PGRST205' } }
    const h = renderHook(() => useGroupUpdate('t1', 'plan'), { wrapper })
    await new Promise((r) => setTimeout(r, 20))
    expect(h.result.current.emailGroup).toBeNull()
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('offers nothing while emails are not really being sent', async () => {
    db.rpc.mockResolvedValue({ data: false, error: null })
    const h = renderHook(() => useGroupUpdate('t1', 'plan'), { wrapper })
    await waitFor(() => expect(db.rpc).toHaveBeenCalled())
    expect(h.result.current.emailGroup).toBeNull()
  })

  it('keeps the same id when the same message is tried again, and throws the refusal in plain words', async () => {
    db.rpc.mockResolvedValueOnce({ data: true, error: null })
    const h = renderHook(() => useGroupUpdate('t1', 'plan'), { wrapper })
    await waitFor(() => expect(h.result.current.emailGroup).not.toBeNull())
    db.rpc.mockResolvedValueOnce({ data: null, error: { message: 'Failed to fetch' } })
    await expect(h.result.current.emailGroup!.send('Dinner at 20:00')).rejects.toThrow('Check your signal and try again.')
    db.rpc.mockResolvedValueOnce({ data: {}, error: null })
    await h.result.current.emailGroup!.send('Dinner at 20:00')
    db.rpc.mockResolvedValueOnce({ data: null, error: { message: 'Three messages have gone to the group today. Try again tomorrow.', hint: 'daily_limit' } })
    await expect(h.result.current.emailGroup!.send('Dinner at 20:00')).rejects.toThrow('Three messages have gone to the group today.')
    const ids = db.rpc.mock.calls.slice(1).map((c) => c[1].p_client_id)
    expect(ids[0]).toBe(ids[1])
    expect(ids[2]).not.toBe(ids[1])
    // the hint goes on with the sentence, so the sheet can say its own words for a saved code
    db.rpc.mockResolvedValueOnce({ data: null, error: { message: 'no', hint: 'holds_code' } })
    await expect(h.result.current.emailGroup!.send('Gate 9931')).rejects.toMatchObject({ hint: 'holds_code' })
  })
})

describe('useEmailChoices', () => {
  it('is not split until the column can be read', async () => {
    db.row = { data: null, error: { code: '42703' } }
    const h = renderHook(() => useEmailChoices('u1'), { wrapper })
    await new Promise((r) => setTimeout(r, 20))
    expect(h.result.current).toMatchObject({ split: false, personal: true })
    await expect(h.result.current.setPersonal(false)).rejects.toThrow()
  })

  it('reads the second switch', async () => {
    db.row = { data: { personal_emails_enabled: false }, error: null }
    const h = renderHook(() => useEmailChoices('u1'), { wrapper })
    await waitFor(() => expect(h.result.current).toMatchObject({ split: true, personal: false }))
  })
})

describe('useEmailChoices.setPersonal', () => {
  it('goes through set_email_choices: a direct write of the column is refused by the database', async () => {
    db.row = { data: { personal_emails_enabled: true }, error: null }
    db.rpc.mockResolvedValue({ data: { reminders: true, personal: false }, error: null })
    const h = renderHook(() => useEmailChoices('u1'), { wrapper })
    await waitFor(() => expect(h.result.current.split).toBe(true))
    await h.result.current.setPersonal(false)
    expect(db.rpc).toHaveBeenCalledWith('set_email_choices', { p_personal: false })
    db.rpc.mockResolvedValue({ data: null, error: { message: 'x' } })
    await expect(h.result.current.setPersonal(true)).rejects.toThrow("Couldn't save that.")
  })
})
