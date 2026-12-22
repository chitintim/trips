import { describe, expect, it, vi } from 'vitest'
import { clientErrorGroups, fetchAdminHealth, parseHealthReport, problemCount, worstStatus } from './health'

vi.mock('../../../lib/supabase', () => ({ supabase: { rpc: vi.fn() } }))

const raw = {
  generated_at: '2026-12-22T09:00:00Z',
  overall: 'red',
  checks: [
    { key: 'daily_run', title: 'Daily reminders', status: 'green', summary: 'The daily run worked 2 hours ago.', todo: 'Nothing to do.', details: { counts: { emails_sent: 4 } } },
    {
      key: 'client_errors', title: 'Errors people hit', status: 'amber', summary: '5 errors', todo: 'Skim the list.',
      details: { total_24h: 5, by_message: [{ message: 'Cannot read x', count: 4, versions: ['v1', 'v2'] }, { message: 'Other', count: 1, versions: [] }] },
    },
    { key: 'surface', title: 'Database doors', status: 'red', summary: '1 function is open to everyone.', todo: 'Run api_surface.sql.', details: {} },
  ],
}

describe('admin health report', () => {
  it('parses the RPC answer and works out the overall colour itself', () => {
    const r = parseHealthReport(raw)
    expect(r.checks.map((c) => c.key)).toEqual(['daily_run', 'client_errors', 'surface'])
    expect(r.overall).toBe('red')
    expect(r.generatedAt).toBe('2026-12-22T09:00:00Z')
  })

  it('counts the cards that are not green', () => {
    expect(problemCount(parseHealthReport(raw))).toBe(2)
    expect(problemCount(undefined)).toBe(0)
  })

  it('worst colour: red beats amber beats green, empty is green', () => {
    expect(worstStatus(['green', 'amber'])).toBe('amber')
    expect(worstStatus(['amber', 'red', 'green'])).toBe('red')
    expect(worstStatus([])).toBe('green')
  })

  it('a malformed answer shows as an amber card instead of crashing or vanishing', () => {
    const r = parseHealthReport({ checks: [{ key: 'x', status: 'purple' }, null, 'junk'] })
    expect(r.checks).toHaveLength(3)
    expect(r.checks.every((c) => c.status === 'amber')).toBe(true)
    expect(parseHealthReport(null).checks).toEqual([])
    expect(parseHealthReport(null).overall).toBe('green')
  })

  it('reads the grouped browser errors defensively', () => {
    const r = parseHealthReport(raw)
    expect(clientErrorGroups(r.checks[1])).toEqual([
      { message: 'Cannot read x', count: 4, versions: ['v1', 'v2'] },
      { message: 'Other', count: 1, versions: [] },
    ])
    expect(clientErrorGroups(r.checks[0])).toEqual([])
    expect(clientErrorGroups(undefined)).toEqual([])
  })

  it('fetch: calls admin_health with no arguments and throws the plain message on an error', async () => {
    const ok = vi.fn().mockResolvedValue({ data: raw, error: null })
    const report = await fetchAdminHealth(ok)
    expect(ok).toHaveBeenCalledWith('admin_health', {})
    expect(report.checks).toHaveLength(3)
    const bad = vi.fn().mockResolvedValue({ data: null, error: { message: 'Site admins only' } })
    await expect(fetchAdminHealth(bad)).rejects.toThrow('Site admins only')
  })
})

describe('reminders sent without an unsubscribe link', () => {
  const report = (available: boolean) =>
    parseHealthReport({
      checks: [
        { key: 'daily_run', status: 'green', details: { counts: { unsubscribe_links_available: available } } },
        { key: 'emails', status: 'green', summary: '2 reminder items emailed.', todo: 'Nothing to do.', details: {} },
      ],
    })

  it('turns the email card amber and says what to do', () => {
    const r = report(false)
    const card = r.checks[1]
    expect(card.status).toBe('amber')
    expect(card.summary).toContain('without an unsubscribe link')
    expect(card.todo).toContain('UNSUBSCRIBE_SECRET')
    expect(r.overall).toBe('amber')
  })

  it('leaves the card alone when the links are there', () => {
    expect(report(true).checks[1].status).toBe('green')
  })
})
