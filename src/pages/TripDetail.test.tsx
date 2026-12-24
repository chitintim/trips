// @vitest-environment happy-dom
// The phone shell: tabs and sheets live in the address and in the history, so Back steps back through them
// and only then leaves the trip. Data hooks and the four spaces are stubbed; the shell, router, Modal, history,
// bottom bar and header are real.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Modal, ToastProvider } from '../components/ui'
import { resetModalStackForTests } from '../components/ui/Modal/modalStack'

const trip = {
  id: 't1',
  name: 'Alps week',
  location: 'Chamonix',
  start_date: '2027-02-01',
  end_date: '2027-02-08',
  status: 'planning',
  capacity_limit: null,
}

const participantRows = vi.hoisted(() => ({ data: [] as unknown[] }))
const tripQuery = vi.hoisted(() => ({ state: { data: null as unknown, isLoading: false, isError: false, error: null as unknown } }))
const refetchTrip = vi.hoisted(() => vi.fn())

vi.mock('../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))
vi.mock('../hooks/useTripPermissions', () => ({ useTripPermissions: () => ({ canManageTrip: false, isLoading: false }) }))
vi.mock('../lib/queries/useTrip', () => ({
  useTrip: () => ({ ...tripQuery.state, refetch: refetchTrip }),
  useParticipants: () => ({ data: participantRows.data, isLoading: false }),
  useCurrentUserRow: () => ({ data: { id: 'u1', full_name: 'Tim' } }),
}))
vi.mock('../lib/queries/useTripRealtime', () => ({ useTripRealtime: () => undefined }))
vi.mock('../lib/queries/useTodos', () => ({
  useTodos: () => ({ todos: [], holding: false, held: [], allTodos: [], info: [], ...todosState, isLoading: false, isError: false, snapshot: null }),
}))
vi.mock('../lib/queries/usePlanning', () => ({ useSections: () => ({ data: [] }) }))
vi.mock('../lib/queries/useTimeline', () => ({ useTimeline: () => ({ data: [] }) }))
vi.mock('../lib/queries/useExpenses', () => ({ useExpenses: () => ({ data: undefined }) }))
vi.mock('../lib/queries/useSettlements', () => ({ useSettlements: () => ({ data: [] }), useSettlementCarryovers: () => ({ data: [] }) }))
const todosState = vi.hoisted(() => ({ count: 0, hasOverdue: false }))
const addState = vi.hoisted(() => ({ intents: [] as string[] }))
vi.mock('../features/plan/lib/useAddToPlanSave', () => ({ useAddIntents: () => ({ intents: addState.intents, isMember: true }) }))
vi.mock('../features/chat/lib/useChatSettings', () => ({
  useChatAvailability: () => ({ chatOn: false, availability: null, isLoading: false }),
}))

vi.mock('../features/today', () => ({ todayTabConfig: { label: 'Today', Component: () => <div>Today screen</div> } }))
vi.mock('../features/plan/components/PlanTab', () => ({ PlanTab: () => <div>Plan screen</div> }))
vi.mock('../features/plan/components/AddToPlanSheet', () => ({
  AddToPlanSheet: ({ isOpen, initialIntent }: { isOpen: boolean; initialIntent?: string }) => (isOpen ? <div>plan form: {initialIntent}</div> : null),
}))
vi.mock('../features/plan/components/AnswerFlow', () => ({ AnswerFlow: () => null }))
vi.mock('../features/people', () => ({ StatusModal: () => null }))
vi.mock('../features/people/components/PeopleTab', () => ({ PeopleTab: () => <div>People screen</div> }))
vi.mock('../features/people/components/TravelDetailsSheet', () => ({ TravelDetailsSheet: () => null }))
vi.mock('../features/expenses/money-space/MoneySpace', () => ({ MoneySpace: () => <div>Money screen</div> }))
vi.mock('../features/expenses/quick-capture/QuickCaptureSheet', () => ({ QuickCaptureSheet: () => null }))
vi.mock('../features/expenses/settle-up/MarkPaidSheet', () => ({ MarkPaidSheet: () => null }))
vi.mock('../features/decisions/components/QuestionManageSheet', () => ({ QuestionManageSheet: () => null }))
vi.mock('../features/timeline', () => ({ OPEN_QUICK_CAPTURE_EVENT: 'open-quick-capture' }))
vi.mock('../features/organizer/components/OrganizerConsole', () => ({ OrganizerConsole: () => null }))
vi.mock('../features/retrospective', () => ({ retroConfig: { Component: () => null } }))
vi.mock('../features/chat', () => ({ LazyChatSheet: () => null }))
vi.mock('../features/notes', () => ({ NoteComposer: () => <div>note form</div> }))
vi.mock('../features/people/components/ConfirmationSettingsSheet', () => ({ ConfirmationSettingsSheet: () => null }))
vi.mock('../features/calendar/CalendarLinkPanel', () => ({ CalendarLinkSheet: () => null }))
vi.mock('../features/chat/components/AssistantTripSettings', () => ({ AssistantTripSettings: () => null }))
vi.mock('../features/dashboard/components/CreateTripWizard', () => ({ CreateTripWizard: () => null }))
vi.mock('../components/AddParticipantModal', () => ({ AddParticipantModal: () => null }))
vi.mock('../components/ProfileModal', () => ({
  ProfileModal: ({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) => (
    <Modal isOpen={isOpen} onClose={onClose} title="Your profile">
      profile form
    </Modal>
  ),
}))
// The to-dos sheet: a real Modal, so the `?sheet=todos` name and reopening are exercised.
vi.mock('../features/actions/components/NewTodoSheet', () => ({
  NewTodoSheet: ({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) => (
    <Modal isOpen={isOpen} onClose={onClose} title="New to-do">
      new to-do form
    </Modal>
  ),
}))
vi.mock('../features/actions/components/ActionsSheet', () => ({
  ActionsSheet: ({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) => (
    <Modal isOpen={isOpen} onClose={onClose} title="Trip to-dos">
      to-do list
    </Modal>
  ),
}))

import { TripDetail } from './TripDetail'

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 40)) })

function mount(url: string) {
  window.history.replaceState(null, '', url)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<Link to="/t1">open the trip</Link>} />
            <Route path="/:tripId/:space?" element={<TripDetail />} />
          </Routes>
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  )
}

const back = async () => {
  act(() => window.history.back())
  await settle()
}

beforeEach(() => {
  tripQuery.state = { data: trip, isLoading: false, isError: false, error: null }
  participantRows.data = []
  todosState.count = 0
  todosState.hasOverdue = false
  addState.intents = []
  refetchTrip.mockReset()
})
afterEach(() => resetModalStackForTests())

describe('trip address and Back', () => {
  it('each tab is its own address and Back steps back through them, then leaves the trip', async () => {
    mount('/')
    fireEvent.click(screen.getByText('open the trip'))
    await settle()
    expect(screen.getByText('Today screen')).toBeTruthy()

    const nav = screen.getAllByRole('navigation', { name: 'Trip sections' })[1]
    fireEvent.click(within(nav).getByRole('button', { name: /Plan/ }))
    await settle()
    expect(window.location.pathname).toBe('/t1/plan')
    expect(screen.getByText('Plan screen')).toBeTruthy()
    fireEvent.click(within(nav).getByRole('button', { name: /Money/ }))
    await settle()
    expect(window.location.pathname).toBe('/t1/money')

    await back()
    expect(window.location.pathname).toBe('/t1/plan')
    expect(screen.getByText('Plan screen')).toBeTruthy()
    await back()
    expect(window.location.pathname).toBe('/t1')
    expect(screen.getByText('Today screen')).toBeTruthy()
    await back()
    expect(window.location.pathname).toBe('/')
    expect(screen.getByText('open the trip')).toBeTruthy()
  })

  it('Back closes an open sheet first and stays on the same tab', async () => {
    mount('/t1/money')
    await settle()
    expect(screen.getByText('Money screen')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^Trip menu/ }))
    fireEvent.click(within(screen.getByRole('dialog', { name: /Trip menu/ })).getByRole('button', { name: /Profile/ }))
    await settle()
    expect(screen.getByRole('dialog', { name: 'Your profile' })).toBeTruthy()

    await back()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(window.location.pathname).toBe('/t1/money')
    expect(screen.getByText('Money screen')).toBeTruthy()
  })

  it('a refresh keeps the tab', async () => {
    const first = mount('/t1/people')
    await settle()
    expect(screen.getByText('People screen')).toBeTruthy()
    first.unmount()
    mount('/t1/people')
    await settle()
    expect(screen.getByText('People screen')).toBeTruthy()
  })

  it('reopens a read-only sheet named in the address, and leaves a clean address behind it', async () => {
    mount('/t1/plan?sheet=todos')
    await settle()
    expect(screen.getByRole('dialog', { name: 'Trip to-dos' })).toBeTruthy()
    // the sheet registered its own entry (still named), the page entry under it no longer carries ?sheet=
    expect(window.location.search).toBe('?sheet=todos')
    await back()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(window.location.search).toBe('')
    expect(window.location.pathname).toBe('/t1/plan')
  })

  it('does not reopen a form sheet from the address', async () => {
    mount('/t1?sheet=add')
    await settle()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(window.location.search).toBe('')
  })

  it('an unknown space lands on Today', async () => {
    mount('/t1/nonsense')
    await settle()
    expect(window.location.pathname).toBe('/t1')
    expect(screen.getByText('Today screen')).toBeTruthy()
  })

  it('an old ?tab= link becomes the matching address without an extra history entry', async () => {
    window.history.replaceState(null, '', '/')
    mount('/t1?tab=money')
    await settle()
    expect(window.location.pathname).toBe('/t1/money')
    expect(window.location.search).toBe('')
    expect(screen.getByText('Money screen')).toBeTruthy()
  })
})

describe('landmarks, titles and the bottom bar', () => {
  it('has one main, one h1, labelled navs and a per-space title', async () => {
    mount('/t1/money')
    await settle()
    expect(document.querySelectorAll('main')).toHaveLength(1)
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getAllByRole('navigation', { name: 'Trip sections' }).length).toBeGreaterThan(0)
    expect(document.title.startsWith('Money · Alps week')).toBe(true)
  })

  it('keeps five slots with an empty middle when there is nothing to add', async () => {
    mount('/t1')
    await settle()
    const nav = screen.getAllByRole('navigation', { name: 'Trip sections' })[1]
    expect(nav.querySelector('[data-nav-placeholder]')).toBeTruthy()
    expect(within(nav).queryByRole('button', { name: 'Add' })).toBeNull()
  })

  it('has the same Add on every tab, and Back closes its sheet', async () => {
    participantRows.data = [{ user_id: 'u1', active: true, confirmation_status: 'confirmed', role: 'participant', user: { full_name: 'Sam' } }]
    mount('/t1')
    await settle()
    const nav = screen.getAllByRole('navigation', { name: 'Trip sections' })[1]
    for (const name of ['Today', 'Plan', 'Money', 'People']) {
      fireEvent.click(within(nav).getByRole('button', { name }))
      await settle()
      fireEvent.click(within(nav).getByRole('button', { name: 'Add' }))
      await settle()
      const sheet = screen.getByRole('dialog', { name: 'Add' })
      expect(within(sheet).getAllByRole('button').map((b) => b.textContent).filter(Boolean).map((t) => t!.slice(0, 4))).toEqual(['Expe', 'To-d', 'Note'])
      await back()
      expect(screen.queryByRole('dialog')).toBeNull()
    }
  })

  it('a row of the Add sheet closes it and opens the real form', async () => {
    participantRows.data = [{ user_id: 'u1', active: true, confirmation_status: 'confirmed', role: 'participant', user: { full_name: 'Sam' } }]
    addState.intents = ['idea']
    mount('/t1')
    await settle()
    const nav = screen.getAllByRole('navigation', { name: 'Trip sections' })[1]
    const pick = async (row: RegExp) => {
      fireEvent.click(within(nav).getByRole('button', { name: 'Add' }))
      await settle()
      fireEvent.click(within(screen.getByRole('dialog', { name: 'Add' })).getByRole('button', { name: row }))
      await settle()
    }
    await pick(/^To-do/)
    expect(screen.getByRole('dialog', { name: 'New to-do' })).toBeTruthy()
    expect(screen.queryByRole('dialog', { name: 'Add' })).toBeNull()
    await back()
    await pick(/^An idea/)
    expect(screen.getByText('plan form: idea')).toBeTruthy()
    await pick(/^Note/)
    expect(screen.getByText('note form')).toBeTruthy()
  })

  it('puts the to-do count on Today and reads it out', async () => {
    todosState.count = 9
    todosState.hasOverdue = true
    mount('/t1/money')
    await settle()
    const nav = screen.getAllByRole('navigation', { name: 'Trip sections' })[1]
    const today = within(nav).getByRole('button', { name: 'Today, 9 to-dos, some past their date' })
    expect(today.querySelector('[data-count]')!.textContent).toBe('9')
    expect(today.querySelector('[data-count]')!.className).toContain('--danger')
  })

  it('offers Profile but not Sign out from the trip menu', async () => {
    mount('/t1')
    await settle()
    fireEvent.click(screen.getByRole('button', { name: /^Trip menu/ }))
    const menu = screen.getByRole('dialog', { name: /Trip menu/ })
    expect(within(menu).getByRole('button', { name: /Profile/ })).toBeTruthy()
    expect(within(menu).queryByRole('button', { name: /Sign out/ })).toBeNull()
  })
})

describe('trip loading', () => {
  it("a failed load says so and offers another try (it is not \"we can't find it\")", async () => {
    tripQuery.state = { data: undefined, isLoading: false, isError: true, error: new Error('network') }
    mount('/t1')
    await settle()
    expect(screen.getByText("We couldn't load this trip")).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(refetchTrip).toHaveBeenCalled()
    expect(screen.queryByText("We can't find this trip")).toBeNull()
  })

  it('a real "no such trip" answer says not found', async () => {
    tripQuery.state = { data: undefined, isLoading: false, isError: true, error: Object.assign(new Error('x'), { code: 'PGRST116' }) }
    mount('/t1')
    await settle()
    expect(screen.getByText("We can't find this trip")).toBeTruthy()
  })
})
