import { afterEach, describe, expect, it, vi } from 'vitest'
import { queryClient } from './queryClient'
import { reportError } from '../reportError'

vi.mock('../reportError', () => ({ reportError: vi.fn() }))

// In Node TanStack Query takes itself to be on a server, where nothing is ever dropped: a `window` before it loads makes it a phone.
vi.hoisted(() => {
  ;(globalThis as { window?: unknown }).window = globalThis
})

afterEach(() => {
  queryClient.clear()
  vi.useRealTimers()
})

describe('what was fetched for a trip stays while the app is open (review 143 item 10)', () => {
  // With no signal there is nothing to fetch it again from: a tab left for more than five minutes must still have its data.
  it.each([
    ['trip', 't1', 'expenses'],
    ['trip', 't1', 'participants', 'all'],
    ['trips'],
    ['currentUser', 'u1'],
  ])('keeps %s %s after a quiet hour with nothing on screen reading it', (...key) => {
    vi.useFakeTimers()
    queryClient.setQueryData(key, ['kept'])
    vi.advanceTimersByTime(60 * 60_000)
    expect(queryClient.getQueryData(key)).toEqual(['kept'])
  })

  it('still lets go of everything else', () => {
    vi.useFakeTimers()
    queryClient.setQueryData(['adminHealth'], ['old'])
    vi.advanceTimersByTime(60 * 60_000)
    expect(queryClient.getQueryData(['adminHealth'])).toBeUndefined()
  })
})

describe('a row that is not there is not a browser error where the read says so', () => {
  const rows = (n: number) => Object.assign(new Error('JSON object requested, multiple (or no) rows returned'), { code: 'PGRST116', details: `The result contains ${n} rows` })
  const fail = (error: Error, meta?: Record<string, unknown>) =>
    queryClient.fetchQuery({ queryKey: ['read', error.message, meta, Math.random()], queryFn: () => Promise.reject(error), retry: false, meta }).catch(() => undefined)

  afterEach(() => vi.mocked(reportError).mockClear())

  it('says nothing about no rows', async () => {
    await fail(rows(0), { mayBeGone: true })
    expect(reportError).not.toHaveBeenCalled()
  })

  it.each([
    ['no rows from a read that expects its row', rows(0), undefined],
    ['two rows where one was asked for', rows(2), { mayBeGone: true }],
    ['ten rows', rows(10), { mayBeGone: true }],
    ['any other failure of a read that may be gone', Object.assign(new Error('permission denied'), { code: '42501' }), { mayBeGone: true }],
  ])('still reports %s', async (_what, error, meta) => {
    await fail(error, meta)
    expect(reportError).toHaveBeenCalledWith(error, 'query-cache')
  })
})
