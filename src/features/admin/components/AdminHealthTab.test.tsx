// @vitest-environment happy-dom
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { AdminHealthTab, AdminHealthTabLabel } from './AdminHealthTab'

const callRpc = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/callRpc', () => ({ callRpc }))
vi.mock('../../../lib/supabase', () => ({ supabase: { rpc: vi.fn() } }))

const report = (overall: string, checks: unknown[]) => ({ data: { generated_at: '2026-12-22T09:00:00Z', overall, checks }, error: null })
const card = (key: string, title: string, status: string, summary: string, todo: string, details = {}) => ({ key, title, status, summary, todo, details })

beforeEach(() => callRpc.mockReset())

describe('AdminHealthTab', () => {
  it('shows a card per check with the colour in words, the summary and a what-to-do line', async () => {
    callRpc.mockResolvedValue(report('red', [
      card('daily_run', 'Daily reminders', 'red', 'The daily reminder run has not worked for more than a day.', 'Open Supabase, Edge Functions, auto-chase, Logs.'),
      card('fx', 'Exchange rates', 'green', 'Exchange rates were refreshed 1 days ago.', 'Nothing to do.'),
    ]))
    renderWithProviders(<AdminHealthTab />)
    await waitFor(() => expect(screen.getByTestId('health-daily_run')).toBeTruthy())
    const run = screen.getByTestId('health-daily_run')
    expect(run.getAttribute('data-status')).toBe('red')
    expect(run.textContent).toContain('Needs you')
    expect(run.textContent).toContain('What to do: Open Supabase')
    expect(screen.getByTestId('health-fx').textContent).toContain('All good')
    expect(screen.getByText('Something needs you.')).toBeTruthy()
  })

  it('lists the browser errors grouped by message with how often and on which version', async () => {
    callRpc.mockResolvedValue(report('amber', [
      card('client_errors', 'Errors people hit', 'amber', '5 errors were reported.', 'Skim the list.', { by_message: [{ message: 'Cannot read x', count: 4, versions: ['abc123'] }] }),
    ]))
    renderWithProviders(<AdminHealthTab />)
    await waitFor(() => expect(screen.getByText('Cannot read x')).toBeTruthy())
    expect(screen.getByText('4×')).toBeTruthy()
    expect(screen.getByText('version abc123')).toBeTruthy()
  })

  it('says plainly when the report cannot be loaded (for example the update has not been applied yet)', async () => {
    callRpc.mockResolvedValue({ data: null, error: { message: 'function admin_health() does not exist' } })
    renderWithProviders(<AdminHealthTab />)
    await waitFor(() => expect(screen.getByText(/Couldn't load the health report/)).toBeTruthy())
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
    expect(document.body.textContent).not.toContain('does not exist') // no raw technical error on screen
  })
})

describe('AdminHealthTabLabel', () => {
  // 142, 5.2: words, not a dot. A dot said something was wrong without saying what.
  it('says how many checks to look at, red or amber, and only "Health" when all is well', async () => {
    callRpc.mockResolvedValue(report('red', [card('a', 'A', 'red', 's', 't'), card('b', 'B', 'amber', 's', 't'), card('c', 'C', 'green', 's', 't')]))
    const first = renderWithProviders(<AdminHealthTabLabel />)
    await waitFor(() => expect(first.container.textContent).toContain('2 to check'))
    expect(first.container.querySelector('.text-\\[var\\(--text-danger\\)\\]')).toBeTruthy()
    expect(screen.queryByRole('img')).toBeNull()
    first.unmount()

    callRpc.mockResolvedValue(report('amber', [card('a', 'A', 'amber', 's', 't')]))
    const second = renderWithProviders(<AdminHealthTabLabel />)
    await waitFor(() => expect(second.container.textContent).toContain('1 to check'))
    expect(second.container.querySelector('.text-\\[var\\(--text-warn\\)\\]')).toBeTruthy()
    second.unmount()

    callRpc.mockResolvedValue(report('green', [card('a', 'A', 'green', 's', 't')]))
    const third = renderWithProviders(<AdminHealthTabLabel />)
    await waitFor(() => expect(callRpc).toHaveBeenCalledTimes(3))
    expect(third.container.textContent).toBe('Health')
  })
})
