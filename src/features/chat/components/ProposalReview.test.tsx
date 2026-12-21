// @vitest-environment happy-dom
// ProposalReview: an action is CLAIMED on the server before it is written (a second device sees it as applied), a failed write gives the claim back,
// and the ids of rows made earlier (ref:<key>) are remembered across reloads.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import { renderWithProviders } from '../../../test/renderWithProviders'

const claim = vi.fn()
const release = vi.fn()
const record = vi.fn()
const apply = vi.fn()
const showToast = vi.fn()
const updateStatus = vi.fn(async () => undefined)

vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))
vi.mock('../../../components/ui', async (orig) => ({ ...(await orig<typeof import('../../../components/ui')>()), useToast: () => ({ showToast }) }))
vi.mock('../../../lib/queries/usePlanning', () => ({ useSections: () => ({ data: [] }) }))
vi.mock('../../../lib/queries/useProposals', () => ({ useUpdateProposalStatus: () => ({ mutateAsync: updateStatus }) }))
vi.mock('../../organizer/lib/activity', () => ({ useTripActivityLog: () => vi.fn() }))
vi.mock('../lib/proposalClaims', async (orig) => ({
  ...(await orig<typeof import('../lib/proposalClaims')>()),
  claimProposalAction: (...a: unknown[]) => claim(...a),
  releaseProposalAction: (...a: unknown[]) => release(...a),
  recordProposalCreated: (...a: unknown[]) => record(...a),
}))
vi.mock('../lib/applyProposal', async (orig) => ({ ...(await orig<typeof import('../lib/applyProposal')>()), applyAction: (...a: unknown[]) => apply(...a) }))

import { ProposalReview } from './ProposalReview'
import type { AiProposal } from '../../../lib/queries/useProposals'
import type { Trip } from '../../../types'

const TRIP_ID = '11111111-1111-4111-8111-111111111111'
const TRIP = { id: TRIP_ID, base_currency: 'GBP' } as unknown as Trip
const SECTION = '44444444-4444-4444-8444-444444444444'
const OPTION = '33333333-3333-4444-8444-333333333333'
const createSection = { type: 'create_section', idempotency_key: 'q-new', trip_id: TRIP_ID, title: 'Where do we eat?', section_type: 'transport', decision_shape: 'vote' }
const moveOption = { type: 'move_option', idempotency_key: 'm1', option_id: OPTION, to_section_id: 'ref:q-new' }
const proposal = (actions: unknown[], appliedKeys: unknown[] = []) =>
  ({ id: 'prop-1', trip_id: TRIP_ID, actions, applied_keys: appliedKeys, status: 'pending' }) as unknown as AiProposal

/** A plain in-memory Storage: the test runtime's own localStorage is not always there. */
function memoryStorage(): Storage {
  const data = new Map<string, string>()
  return {
    get length() { return data.size },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, String(v)),
  }
}

beforeEach(() => {
  Object.defineProperty(window, 'localStorage', { value: memoryStorage(), configurable: true })
  for (const f of [claim, release, record, apply, showToast, updateStatus]) f.mockReset()
  updateStatus.mockResolvedValue(undefined)
  claim.mockResolvedValue('claimed')
  apply.mockResolvedValue(null)
})
afterEach(() => cleanup())

describe('ProposalReview', () => {
  it('claims before it writes, and records the id of a row it made', async () => {
    apply.mockResolvedValueOnce({ table: 'planning_sections', id: 'new-section-id' })
    renderWithProviders(<ProposalReview proposal={proposal([createSection])} trip={TRIP} />)
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(screen.getByText('Applied')).toBeTruthy())
    expect(claim).toHaveBeenCalledWith('prop-1', 'q-new')
    expect(claim.mock.invocationCallOrder[0]).toBeLessThan(apply.mock.invocationCallOrder[0])
    expect(record).toHaveBeenCalledWith('prop-1', 'q-new', 'new-section-id')
    expect(release).not.toHaveBeenCalled()
  })

  it('a card another device already applied shows as Applied from the start, and is not offered again', () => {
    renderWithProviders(<ProposalReview proposal={proposal([createSection], [{ key: 'q-new', created_id: 'x' }])} trip={TRIP} />)
    expect(screen.getByText('Applied')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
  })

  it('when the claim is already held (another device was a moment ahead) nothing is written and the card says applied', async () => {
    claim.mockResolvedValueOnce('already')
    renderWithProviders(<ProposalReview proposal={proposal([createSection])} trip={TRIP} />)
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(screen.getByText('Applied')).toBeTruthy())
    expect(apply).not.toHaveBeenCalled()
  })

  it('a failed write gives the claim back and offers Try again, with an honest message', async () => {
    apply.mockRejectedValueOnce(new Error('That item no longer exists.'))
    renderWithProviders(<ProposalReview proposal={proposal([createSection])} trip={TRIP} />)
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(screen.getByText('Failed')).toBeTruthy())
    expect(release).toHaveBeenCalledWith('prop-1', 'q-new')
    expect(screen.getByText('That item no longer exists.')).toBeTruthy()
    expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }))
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.getByText('Applied')).toBeTruthy())
  })

  it('a claim refused by the server (not allowed) writes nothing and tells the person', async () => {
    claim.mockRejectedValueOnce(new Error('Only the person who asked for this, or an organiser, can approve it.'))
    renderWithProviders(<ProposalReview proposal={proposal([createSection])} trip={TRIP} />)
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(screen.getByText('Failed')).toBeTruthy())
    expect(apply).not.toHaveBeenCalled()
    expect(release).not.toHaveBeenCalled()
  })

  it('a ref to a question made before a reload resolves from the id the server remembered', async () => {
    renderWithProviders(<ProposalReview proposal={proposal([createSection, moveOption], [{ key: 'q-new', created_id: SECTION }])} trip={TRIP} />)
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(apply).toHaveBeenCalled())
    const refs = apply.mock.calls[0][2] as Map<string, string>
    expect(refs.get('q-new')).toBe(SECTION)
    expect(apply.mock.calls[0][0]).toMatchObject({ type: 'move_option' })
  })

  it('the proposal status is only set once every card is settled', async () => {
    renderWithProviders(<ProposalReview proposal={proposal([createSection, moveOption])} trip={TRIP} />)
    apply.mockResolvedValueOnce({ table: 'planning_sections', id: SECTION })
    fireEvent.click(screen.getAllByRole('button', { name: 'Approve' })[0])
    await waitFor(() => expect(screen.getAllByText('Applied').length).toBe(1))
    expect(updateStatus).not.toHaveBeenCalled()
  })
})
