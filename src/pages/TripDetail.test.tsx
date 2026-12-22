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

const tripQuery = vi.hoisted(() => ({ state: { data: null as unknown, isLoading: false, isError: false, error: null as unknown } }))
const refetchTrip = vi.hoisted(() => vi.fn())

vi.mock('../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))
vi.mock('../hooks/useTripPermissions', () => ({ useTripPermissions: () => ({ canManageTrip: false, isLoading: false }) }))
vi.mock('../lib/queries/useTrip', () => ({
  useTrip: () => ({ ...tripQuery.state, refetch: refetchTrip }),
  useParticipants: () => ({ data: [], isLoading: false }),
  useCurrentUserRow: () => ({ data: { id: 'u1', full_name: 'Tim' } }),
}))
vi.mock('../lib/queries/useTripRealtime', () => ({ useTripRealtime: () => undefined }))
vi.mock('../lib/queries/useTodos', () => ({
  useTodos: () => ({ todos: [], holding: false, held: [], allTodos: [], info: [], count: 0, hasOverdue: false, isLoading: false, isError: false, snapshot: null }),
}))
vi.mock('../lib/queries/usePlanning', () => ({ useSections: () => ({ data: [] }) }))
vi.mock('../lib/queries/useTimeline', () => ({ useTimeline: () => ({ data: [] }) }))
vi.mock('../lib/queries/useExpenses', () => ({ useExpenses: () => ({ data: undefined }) }))
vi.mock('../lib/queries/useSettlements', () => ({ useSettlements: () => ({ data: [] }) }))
vi.mock('../features/plan/lib/useAddToPlanSave', () => ({ useAddIntents: () => ({ intents: [] }) }))
vi.mock('../features/chat/lib/useChatSettings', () => ({
  useChatAvailability: () => ({ chatOn: false, availability: null, isLoading: false }),
}))
vi.mock('../lib/signOut', () => ({ signOutAndLeave: vi.fn(async () => ({ error: null })) }))

vi.mock('../features/today', () => ({ todayTabConfig: { label: 'Today', icon: '☀️', Component: () => <div>Today screen</div> } }))
vi.mock('../features/plan', () => ({
  planTabConfig: { label: 'Plan', icon: '🗓️', Component: () => <div>Plan screen</div> },
  AddToPlanSheet: () => null,
  AnswerFlow: () => null,
}))
vi.mock('../features/people', () => ({
  peopleTabConfig: { label: 'People', icon: '👥', Component: () => <div>People screen</div> },
  StatusModal: () => null,
  TravelDetailsSheet: () => null,
}))
vi.mock('../features/expenses', () => ({ MoneySpace: () => <div>Money screen</div>, QuickCaptureSheet: () => null }))
vi.mock('../features/expenses/settle-up/MarkPaidSheet', () => ({ MarkPaidSheet: () => null }))
vi.mock('../features/expenses/quick-capture/addExpenseEntry', () => ({ ADD_EXPENSE_LABEL: 'Add expense', ADD_EXPENSE_NAV_ICON: '＋' }))
vi.mock('../features/decisions', () => ({ QuestionManageSheet: () => null }))
vi.mock('../features/timeline', () => ({ OPEN_QUICK_CAPTURE_EVENT: 'open-quick-capture' }))
vi.mock('../features/organizer', () => ({ OrganizerConsole: () => null }))
vi.mock('../features/retrospective', () => ({ retroConfig: { Component: () => null } }))
vi.mock('../features/chat', () => ({ chatEntryConfig: { icon: '✨', label: 'Ask' }, LazyChatSheet: () => null }))
vi.mock('../features/chat/components/AssistantTripSettings', () => ({ AssistantTripSettings: () => null }))
vi.mock('../features/dashboard', () => ({ CreateTripWizard: () => null }))
vi.mock('../components', () => ({ AddParticipantModal: () => null }))
vi.mock('../components/ProfileModal', () => ({
  ProfileModal: ({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) => (
    <Modal isOpen={isOpen} onClose={onClose} title="Your profile">
      profile form
    </Modal>
  ),
}))
// The to-dos sheet: a real Modal, so the `?sheet=todos` name and reopening are exercised.
vi.mock('../features/actions', () => ({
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
    fireEvent.click(screen.getByRole('button', { name: 'Trip menu' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /Profile/ }))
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

  it('keeps five slots with an empty middle on Today, and a labelled button on Money', async () => {
    mount('/t1')
    await settle()
    const nav = screen.getAllByRole('navigation', { name: 'Trip sections' })[1]
    expect(nav.querySelector('[aria-hidden="true"].flex-1')).toBeTruthy()
    expect(within(nav).queryByText('Your to-dos')).toBeNull()
    fireEvent.click(within(nav).getByRole('button', { name: /Money/ }))
    await settle()
    const add = within(nav).getByRole('button', { name: /Add expense/ })
    expect(add.textContent).toContain('Add expense')
  })

  it('offers Profile and Sign out from the trip menu', async () => {
    mount('/t1')
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Trip menu' }))
    expect(screen.getByRole('menuitem', { name: /Profile/ })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: /Sign out/ })).toBeTruthy()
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
