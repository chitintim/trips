// @vitest-environment happy-dom
// A link followed while what is on screen is a saved copy: "it isn't there" is never said of old data.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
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
  useTodos: () => ({ todos: [], holding: false, held: [], allTodos: [], info: [], ...todosState, isLoading: false, isError: false, snapshot: snapshotState.value }),
}))
vi.mock('../lib/queries/usePlanning', () => ({ useSections: () => ({ data: [] }) }))
vi.mock('../lib/queries/useTimeline', () => ({ useTimeline: () => ({ data: [] }) }))
vi.mock('../lib/queries/useExpenses', () => ({ useExpenses: () => ({ data: undefined }) }))
vi.mock('../lib/queries/useSettlements', () => ({ useSettlements: () => ({ data: [] }), useSettlementCarryovers: () => ({ data: [] }) }))
const snapshotState = vi.hoisted(() => ({ value: { sections: [], actions: [], checklists: [], bookings: [], settlements: [] } }))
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

import { setSavedCopyAt } from '../lib/offline/savedCopy'

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 60)) })
const online = (value: boolean) => Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => value })

function mount(url: string) {
  window.history.replaceState(null, '', url)
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/:tripId/:space?" element={<TripDetail />} />
          </Routes>
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  )
}

beforeEach(() => {
  tripQuery.state = { data: trip, isLoading: false, isError: false, error: null }
})
afterEach(() => {
  setSavedCopyAt(null)
  online(true)
  resetModalStackForTests()
})

describe('a link to something that is not in a saved copy', () => {
  it('without signal says that it needs it', async () => {
    online(false)
    setSavedCopyAt(Date.now())
    mount('/t1?open=todo:new-one')
    await settle()
    expect(screen.getByText('That needs signal.')).toBeTruthy()
    expect(screen.queryByText("That to-do isn't on the list any more.")).toBeNull()
  })

  it('with signal waits for fresh data before saying anything', async () => {
    setSavedCopyAt(Date.now())
    mount('/t1?open=todo:new-one')
    await settle()
    expect(screen.queryByText("That to-do isn't on the list any more.")).toBeNull()
    act(() => setSavedCopyAt(null))
    await settle()
    expect(screen.getByText("That to-do isn't on the list any more.")).toBeTruthy()
  })

  it('an expense link goes to Money with the expense named', async () => {
    mount('/t1?open=expense:x1')
    await settle()
    expect(window.location.pathname + window.location.search).toBe('/t1/money?expense=x1')
  })
})
