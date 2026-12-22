// @vitest-environment happy-dom
// BUG-PLAN-01: opening a question's settings and saving must NOT move its answer-by time. The field shows the trip's clock, is written only when changed,
// and a new question is one save_question call with one id (a double tap makes one question).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'

vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())
vi.mock('../../../lib/reportError', () => ({ reportError: vi.fn() }))
vi.mock('../../../lib/queries/useTrip', async (orig) => ({ ...(await orig<typeof import('../../../lib/queries/useTrip')>()), useTrip: () => ({ data: { id: 'trip-1', time_zone: 'Asia/Hong_Kong' } }) }))
vi.mock('../../../lib/queries/usePlanning', async (orig) => ({
  ...(await orig<typeof import('../../../lib/queries/usePlanning')>()),
  useVotes: () => ({ data: [] }),
  useQuestionPasses: () => ({ passes: [] }),
}))

import { supabaseMock, resetSupabaseMock } from '../../../test/supabaseMock'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { ToastProvider } from '../../../components/ui'
import { SectionEditorSheet } from './SectionEditorSheet'
import type { SectionWithOptions } from '../../../lib/queries/usePlanning'

// 17:00 on 24 Dec 2026 in Hong Kong is 09:00 UTC
const section = {
  id: 's1', trip_id: 'trip-1', title: 'Where to eat?', description: null, status: 'in_progress', section_type: 'activities', order_index: 0, metadata: { decision_shape: 'vote' },
  voting_method: 'single', hide_votes_until_close: true, allow_multiple_selections: false, quorum: null, vote_deadline: '2026-12-24T09:00:00+00:00',
  created_at: 'c', updated_at: '2026-12-20T10:00:00.5+00:00', options: [],
} as unknown as SectionWithOptions

function open(sec: SectionWithOptions | null) {
  const onClose = vi.fn()
  renderWithProviders(
    <ToastProvider>
      <SectionEditorSheet isOpen onClose={onClose} tripId="trip-1" section={sec} />
    </ToastProvider>
  )
  return onClose
}
const calls = () => supabaseMock.rpc.mock.calls.filter((c) => c[0] === 'save_question')

beforeEach(() => resetSupabaseMock())

describe('SectionEditorSheet', () => {
  it('shows the answer-by time on the trip\'s clock and saves a description change WITHOUT sending the deadline', async () => {
    supabaseMock.rpc.mockResolvedValue({ data: { id: 's1', created: false, replayed: false, updated_at: 'n', option_ids: [] }, error: null })
    const onClose = open(section)
    expect((screen.getAllByLabelText(/answer by/i)[0] as HTMLInputElement).value).toBe('2026-12-24T17:00')
    fireEvent.change(screen.getByLabelText(/description/i), { target: { value: 'Only the description changed' } })
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
    await waitFor(() => expect(calls()).toHaveLength(1))
    const args = calls()[0][1]
    expect(args.p_client_id).toBe('s1')
    expect(args.p_expected_updated_at).toBe('2026-12-20T10:00:00.5+00:00')
    expect(args.p_section.description).toBe('Only the description changed')
    expect('vote_deadline' in args.p_section).toBe(false)
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('a deadline the person did change is written as that time on the trip clock', async () => {
    supabaseMock.rpc.mockResolvedValue({ data: { id: 's1', created: false, replayed: false, updated_at: 'n', option_ids: [] }, error: null })
    open(section)
    fireEvent.change(screen.getAllByLabelText(/answer by/i)[0], { target: { value: '2026-12-25T18:30' } })
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
    await waitFor(() => expect(calls()).toHaveLength(1))
    expect(calls()[0][1].p_section.vote_deadline).toBe('2026-12-25T10:30:00.000Z')
  })

  it('a refusal because someone else saved first says so and keeps the sheet open', async () => {
    supabaseMock.rpc.mockResolvedValue({ data: null, error: { message: 'Someone else changed this question while you were editing it. Reload it and make your change again.', code: 'P0001', hint: 'stale' } })
    const onClose = open(section)
    fireEvent.change(screen.getByLabelText(/description/i), { target: { value: 'x' } })
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
    expect(await screen.findByText(/someone else changed this question/i)).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('a new question: two quick taps send ONE call with one id', async () => {
    supabaseMock.rpc.mockResolvedValue({ data: { id: 'x', created: true, replayed: false, updated_at: 'n', option_ids: [] }, error: null })
    open(null)
    fireEvent.change(screen.getByLabelText(/^title/i), { target: { value: 'Where to eat?' } })
    const create = screen.getByRole('button', { name: /create question/i })
    fireEvent.click(create)
    fireEvent.click(create)
    await waitFor(() => expect(calls()).toHaveLength(1))
    const args = calls()[0][1]
    expect(args.p_expected_updated_at).toBeNull()
    expect(args.p_section).toMatchObject({ trip_id: 'trip-1', title: 'Where to eat?', section_type: 'activities', status: 'not_started' })
    expect(args.p_client_id).toMatch(/^[0-9a-f-]{36}$/)
    expect(calls()).toHaveLength(1)
  })
})
