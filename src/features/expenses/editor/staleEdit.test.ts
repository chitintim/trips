// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { describeExpenseChanges, staleEditNotice, useStaleEditBase } from './staleEdit'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'

const exp = (o: Partial<ExpenseWithDetails> = {}): ExpenseWithDetails =>
  ({ id: 'e1', amount: 20, currency: 'GBP', description: 'Dinner', paid_by: 'a', payment_date: '2026-09-01', updated_at: '2026-09-01T10:00:00Z', splits: [{ user_id: 'a', amount: 10 }, { user_id: 'b', amount: 10 }], ...o }) as unknown as ExpenseWithDetails

describe('describeExpenseChanges / staleEditNotice', () => {
  it('names what changed in plain words', () => {
    expect(describeExpenseChanges(exp(), exp({ amount: 25 }))).toEqual(['the amount'])
    expect(describeExpenseChanges(exp(), exp({ amount: 25, description: 'Lunch', paid_by: 'b' }))).toEqual(['the amount', 'what it was for', 'who paid'])
    expect(describeExpenseChanges(exp(), exp({ updated_at: 'later' }))).toEqual([])
  })
  it('notice says the typed text is kept', () => {
    expect(staleEditNotice(['the amount'])).toMatch(/Someone else changed this expense .*\(the amount\)/)
    expect(staleEditNotice([])).toMatch(/What you typed is kept/)
  })
})

describe('useStaleEditBase', () => {
  it('keeps the opening snapshot until a stale refusal, then re-bases on the reloaded expense so the next save can succeed', () => {
    const opened = exp()
    const { result, rerender } = renderHook(({ live }) => useStaleEditBase(opened, live), { initialProps: { live: [opened] } })
    expect(result.current.base?.updated_at).toBe('2026-09-01T10:00:00Z')

    // someone else saved; the list reloads, but no refusal yet: nothing changes under the person's hands
    const changed = exp({ amount: 25, updated_at: '2026-09-01T11:00:00Z' })
    rerender({ live: [changed] })
    expect(result.current.base?.updated_at).toBe('2026-09-01T10:00:00Z')
    expect(result.current.notice).toBeNull()

    // the save is refused as stale
    act(() => result.current.onSaveError(Object.assign(new Error('Someone else changed this expense'), { hint: 'stale' })))
    expect(result.current.base?.updated_at).toBe('2026-09-01T11:00:00Z')
    expect(result.current.notice).toMatch(/the amount/)
  })

  it('waits for the reload when the refusal arrives first', () => {
    const opened = exp()
    const { result, rerender } = renderHook(({ live }) => useStaleEditBase(opened, live), { initialProps: { live: [opened] } })
    act(() => result.current.onSaveError({ hint: 'stale' }))
    expect(result.current.base?.updated_at).toBe('2026-09-01T10:00:00Z')
    expect(result.current.waitingForReload).toBe(true)
    rerender({ live: [exp({ description: 'Lunch', updated_at: '2026-09-01T12:00:00Z' })] })
    expect(result.current.base?.updated_at).toBe('2026-09-01T12:00:00Z')
    expect(result.current.notice).toMatch(/what it was for/)
    expect(result.current.waitingForReload).toBe(false)
  })

  it('ignores other refusals', () => {
    const opened = exp()
    const { result } = renderHook(() => useStaleEditBase(opened, [opened]))
    act(() => result.current.onSaveError({ hint: 'frozen' }))
    expect(result.current.waitingForReload).toBe(false)
  })
})
