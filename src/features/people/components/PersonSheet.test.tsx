// @vitest-environment happy-dom
// What an organiser is told about somebody who has not joined or has no place, with the hooks mocked (the browser suite draws the same from the database's answers).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'

const give = vi.fn(async () => undefined)
const contacts = { joined: true, unplaced: [] as string[] }
const money = { carriedRead: true }
const askedFor: Array<string | undefined> = []
vi.mock('../../../lib/queries/useTripContacts', () => ({
  useTripEmails: (id?: string) => {
    askedFor.push(id)
    return { available: !!id, emailOf: () => (id ? 'gina@example.test' : null), hasJoined: () => contacts.joined }
  },
  useUnplacedPeople: (id?: string) => ({ available: !!id, ids: id ? contacts.unplaced : [], give }),
}))
vi.mock('../../../lib/queries/useTimeline', () => ({ useTimeline: () => ({ data: [] }) }))
vi.mock('../../../lib/queries/useTodos', () => ({
  useWaitingOn: () => ({ waitingOn: { byPerson: [{ userId: 'u2', todos: [{ id: 't1', title: 'Pay what you owe', kind: 'pay', group: 'money' }] }] } }),
}))
vi.mock('../../../lib/queries/useSetReplyFor', () => ({ useSetReplyFor: () => ({ available: false, setReply: vi.fn() }) }))
vi.mock('../../../lib/queries/useExpenses', () => ({ useExpenses: () => ({ data: { expenses: [], settlements: [] } }) }))
vi.mock('../../../lib/queries/useSettlements', () => ({ useSettlementCarryovers: () => ({ data: money.carriedRead ? [] : undefined, isLoading: !money.carriedRead }), useSettlements: () => ({ data: [] }) }))
vi.mock('../../../lib/queries/useConfirmations', () => ({
  useSetParticipantActive: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSetParticipantRole: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('../../../lib/queries/useTrip', () => ({ useTrip: () => ({ data: { name: 'Niseko', confirmation_enabled: true, base_currency: 'GBP' } }), useCurrentUserRow: () => ({ data: null }), useParticipants: () => ({ data: [] }), useAllParticipants: () => ({ data: [] }) }))
vi.mock('../lib/useTripInvitations', () => ({ useTripInvitations: () => ({ data: [], isFetching: false, refetch: async () => ({ data: [] }) }) }))

import { renderWithProviders } from '../../../test/renderWithProviders'
import { ToastProvider } from '../../../components/ui'
import { PersonSheet } from './PersonSheet'

const person = { user_id: 'u2', role: 'participant', confirmation_status: 'pending', confirmation_note: null, user: { full_name: 'Gina Park', first_name: 'Gina' } } as never
const view = (isOrganizer = true) => (
  <ToastProvider>
    <PersonSheet tripId="t1" participant={person} onClose={() => {}} participants={[person]} baseCurrency="GBP" confirmationEnabled currentUserId="me" isOrganizer={isOrganizer} readOnly={false} />
  </ToastProvider>
)
const NOT_JOINED = "Gina hasn't joined yet. No emails go out to somebody who hasn't opened the trip link."
const NO_PLACE = 'No door codes, tickets or payment details until you give them their place.'

beforeEach(() => {
  give.mockClear()
  contacts.joined = true
  contacts.unplaced = []
  askedFor.length = 0
  money.carriedRead = true
})

describe('PersonSheet', () => {
  it('not joined: the sentence in full, the trip link in place of the reminder, and the address', () => {
    contacts.joined = false
    renderWithProviders(view())
    expect(screen.getByText(NOT_JOINED)).toBeTruthy()
    expect(NOT_JOINED).not.toContain('@')
    expect(screen.getByRole('button', { name: 'Send the trip link' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Send a reminder' })).toBeNull()
    expect(screen.getByText('gina@example.test')).toBeTruthy()
  })

  it('joined: the reminder stays and nothing is said', () => {
    renderWithProviders(view())
    expect(screen.queryByText(NOT_JOINED)).toBeNull()
    expect(screen.getByRole('button', { name: 'Send a reminder' })).toBeTruthy()
  })

  it('a member asks for no address and is told none of it', () => {
    contacts.joined = false
    contacts.unplaced = ['u2']
    renderWithProviders(view(false))
    expect(askedFor.every((id) => id === undefined)).toBe(true)
    expect(screen.queryByText(NOT_JOINED)).toBeNull()
    expect(screen.queryByText(NO_PLACE)).toBeNull()
  })

  it('no place: nothing is given by opening; the button gives it; another organiser giving it meanwhile is said', async () => {
    contacts.unplaced = ['u2']
    const { rerender } = renderWithProviders(view())
    expect(screen.getByText(NO_PLACE)).toBeTruthy()
    expect(give).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Give them a place' }))
    await waitFor(() => expect(give).toHaveBeenCalledWith('u2'))
    // said once, where the button was: no pop-up repeating it
    expect(screen.queryByText('Gina has their place')).toBeNull()
    contacts.unplaced = []
    rerender(view())
    expect(screen.getByText('Gina has their place.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Give them a place' })).toBeNull()
  })

  it('the removal check waits for the carried balances: never "no balance" without them', () => {
    money.carriedRead = false
    renderWithProviders(view())
    fireEvent.click(screen.getByRole('button', { name: 'Remove from trip' }))
    expect(document.body.textContent).toContain('Checking the balance')
  })
})
