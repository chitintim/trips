// @vitest-environment happy-dom
// Forms are `noValidate`, so the browser enforces no `required`, `min`, `max` or `step`. Each limit it used to hold is a check in the form's own submit path:
// the button says what is wrong under itself and nothing is written. Length limits stay on the inputs (they work while typing).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import type { ReactElement } from 'react'

const { write, mutation } = vi.hoisted(() => {
  const write = vi.fn(async () => ({}))
  return { write, mutation: () => ({ mutate: write, mutateAsync: write, isPending: false }) }
})
let tripRow: Record<string, unknown>

vi.mock('../lib/supabase', async () => (await import('./supabaseMock')).supabaseModule())
vi.mock('../lib/reportError', () => ({ reportError: vi.fn() }))
// the sheet's wait for the money has its own tests; here the person is known to owe
vi.mock('../lib/queries/useHeld', async () => {
  const { permitFor } = await import('./payPermit')
  return { usePayGate: () => permitFor('me', 'sam', 's1') }
})
vi.mock('../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))
vi.mock('../lib/queries/useTrip', async (orig) => ({
  ...(await orig<typeof import('../lib/queries/useTrip')>()),
  useTrip: () => ({ data: tripRow }),
  useUpdateTrip: mutation,
  useParticipants: () => ({ data: [] }),
}))
vi.mock('../lib/queries/useSettlements', async (orig) => ({ ...(await orig<typeof import('../lib/queries/useSettlements')>()), useUpdateSettlementStatus: mutation }))
vi.mock('../lib/queries/useConfirmations', async (orig) => ({
  ...(await orig<typeof import('../lib/queries/useConfirmations')>()),
  useResetConfirmations: mutation,
  useMoveWaitlistToPending: mutation,
  useUpdateConfirmationStatus: mutation,
}))

vi.mock('../features/announcements/lib/useAnnouncements', async (orig) => ({
  ...(await orig<typeof import('../features/announcements/lib/useAnnouncements')>()),
  useAdminAnnouncements: () => ({ data: [], isLoading: false }),
  useCreateAnnouncement: mutation,
}))

import { resetSupabaseMock, supabaseMock } from './supabaseMock'
import { renderWithProviders } from './renderWithProviders'
import { ToastProvider } from '../components/ui'
import { ProfileModal } from '../components/ProfileModal'
import { TodoFormModal } from '../features/actions/components/TodoFormModal'
import { AdminAnnouncementsTab } from '../features/announcements/components/AdminAnnouncementsTab'
import { AddTodoSheet } from '../features/decisions/components/AddTodoSheet'
import { EventEditorSheet } from '../features/timeline/components/EventEditorSheet'
import { EmailAddressSheet } from '../features/account/components/EmailAddressSheet'
import { ProposalActionEditSheet } from '../features/chat/components/ProposalActionEditSheet'
import { CreateTripWizard } from '../features/dashboard/components/CreateTripWizard'
import { OptionEditorSheet } from '../features/decisions/components/OptionEditorSheet'
import { SectionEditorSheet } from '../features/decisions/components/SectionEditorSheet'
import { MarkPaidSheet } from '../features/expenses/settle-up/MarkPaidSheet'
import { BookingEditorSheet } from '../features/organizer/components/BookingEditorSheet'
import { ChaseSettingsSheet } from '../features/organizer/components/ChaseSettingsSheet'
import { ConfirmationSettingsSheet } from '../features/people/components/ConfirmationSettingsSheet'
import { StatusModal } from '../features/people/components/StatusModal'
import { buildEventInsert, emptyHappening, emptyQuestion, questionProblemField, validateHappening, validateQuestion } from '../features/plan/lib/addFlow'
import type { Trip } from '../types'

const open = (ui: ReactElement) => renderWithProviders(<ToastProvider>{ui}</ToastProvider>)
const type = (label: RegExp | string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const press = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }))
/** Tap the main button: it must say `text` under itself and write nothing. */
function refused(button: RegExp, text: string) {
  const before = supabaseMock.rpc.mock.calls.length // a sheet may read through an rpc as it opens
  press(button)
  expect(screen.getAllByRole('alert').map((a) => a.textContent)).toContain(text)
  expect(text.length).toBeLessThanOrEqual(45)
  expect(write).not.toHaveBeenCalled()
  expect(supabaseMock.rpc.mock.calls).toHaveLength(before)
}

beforeEach(() => {
  write.mockClear()
  resetSupabaseMock()
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {} })
  tripRow = { id: 'trip-1', base_currency: 'GBP', start_date: '2027-01-10', end_date: '2027-01-17', confirmation_enabled: true, chase_settings: {}, capacity_limit: 8 }
})

describe('limits the browser used to hold', () => {
  it('a payment cannot be marked paid on a future day', async () => {
    open(<MarkPaidSheet isOpen onClose={vi.fn()} tripId="trip-1" toName="Sam" settlement={{ id: 's1', status: 'suggested' } as never} />)
    // the form waits until the money says there is something to pay
    await screen.findByLabelText('Date paid')
    type('Date paid', '2999-01-01')
    refused(/^mark as paid$/i, 'Pick today or an earlier day.')
    type('Date paid', '2020-01-01')
    press(/^mark as paid$/i)
    expect(write).toHaveBeenCalledTimes(1)
  })

  it.each([
    [/max reminders/i, '11', 'Use 10 reminders or fewer.'],
    [/max reminders/i, '0', 'Reminders: a whole number, 1 or more.'],
    [/max reminders/i, '2.5', 'Reminders: a whole number, 1 or more.'],
    [/wait before/i, '-1', 'Wait: a number of hours, 0 or more.'],
    [/wait before/i, '', 'Wait: a number of hours, 0 or more.'],
  ])('reminder settings %s = "%s"', (label, value, text) => {
    open(<ChaseSettingsSheet isOpen onClose={vi.fn()} trip={tripRow as unknown as Trip} />)
    type(label, value)
    refused(/save settings/i, text)
  })

  it.each([
    [/^places/i, '0', 'Places: a whole number, 1 or more.'],
    [/^places/i, '2.5', 'Places: a whole number, 1 or more.'],
    [/rough cost/i, '-1', 'Enter the amount without a minus sign.'],
  ])('reply tracking %s = "%s"', (label, value, text) => {
    open(<ConfirmationSettingsSheet isOpen onClose={vi.fn()} tripId="trip-1" isOrganizer />)
    if (String(label).includes('rough')) press(/^more$/i)
    type(label, value)
    refused(/^save/i, text)
  })

  it('a booking needs a title, an amount of 0 or more in pennies, and an end date on or after the start', () => {
    open(<BookingEditorSheet isOpen onClose={vi.fn()} trip={tripRow as unknown as Trip} booking={null} />)
    const save = /add booking/i
    refused(save, 'Say what you booked.')
    type(/what did you book/i, 'Chalet')
    type(/^amount$/i, '-5')
    refused(save, 'Enter the amount without a minus sign.')
    type(/^amount$/i, '1.234')
    refused(save, 'Did you mean £1,234.00 or £1.23?')
    type(/^amount$/i, '1.2345')
    refused(save, 'GBP has 2 decimal places.')
    type(/^amount$/i, '1.20')
    type(/^end date/i, '2027-01-11')
    refused(save, 'Add a start date before the end date.')
    type(/^date of stay \/ travel/i, '2027-01-12')
    refused(save, 'The end date must be on or after the start.')
  })

  it('a suggested expense cannot be given a third decimal', () => {
    const onSave = vi.fn()
    open(<ProposalActionEditSheet isOpen onClose={vi.fn()} tripId="trip-1" onSave={onSave} action={{ type: 'create_expense_draft', amount: 10 }} />)
    type('Amount', '10.005')
    refused(/save changes/i, 'Did you mean £10,005.00 or £10.01?')
    type('Amount', '10.0055')
    refused(/save changes/i, 'GBP has 2 decimal places.')
    expect(onSave).not.toHaveBeenCalled()
  })

  it('the rough cost of a new trip cannot be negative', () => {
    open(<CreateTripWizard isOpen onClose={vi.fn()} />)
    type(/trip name/i, 'Chamonix')
    type(/location/i, 'France')
    press(/^next$/i)
    type(/start date/i, '2027-01-10')
    type(/end date/i, '2027-01-17')
    press(/^next$/i)
    type(/rough cost/i, '-1')
    refused(/create trip/i, 'Enter the amount without a minus sign.')
  })

  it('an option needs a title, whole nights of 1 or more, and complete group sizes', () => {
    open(<OptionEditorSheet isOpen onClose={vi.fn()} tripId="trip-1" sectionId="s1" option={null} />)
    refused(/add option/i, 'Add a title.')
    type(/^title/i, 'Chalet')
    fireEvent.click(screen.getByRole('radio', { name: /per night/i }))
    type(/^nights/i, '0')
    refused(/add option/i, 'Nights must be a whole number, 1 or more.')
    fireEvent.click(screen.getByRole('radio', { name: /group size/i }))
    fireEvent.click(screen.getByRole('button', { name: /add a size/i }))
    type(/up to how many people/i, '6')
    refused(/add option/i, 'Fill in both size and total, or remove it.')
    type(/total price/i, '300')
    type(/up to how many people/i, '1.5')
    refused(/add option/i, 'Group sizes must be whole numbers, 1 or more.')
  })

  it('a question needs a title, and the answers needed are a whole number', () => {
    open(<SectionEditorSheet isOpen onClose={vi.fn()} tripId="trip-1" section={null} />)
    refused(/create question/i, 'Add a title.')
    type(/^title/i, 'Where to eat?')
    type(/answers needed/i, '2.5')
    refused(/create question/i, 'Answers needed must be a whole number.')
  })

  it('"I\'ll know by this date" cannot be in the past', () => {
    const me = { user_id: 'u1', confirmation_status: 'pending', conditional_date: '2020-01-01', user: { full_name: 'Ada' } }
    open(<StatusModal isOpen onClose={vi.fn()} tripId="trip-1" participant={me as never} participants={[me as never]} capacityLimit={null} />)
    fireEvent.click(screen.getByText(/not sure yet/i))
    fireEvent.click(screen.getByText(/a date/i, { selector: 'button *' }))
    type(/know by this date/i, '2020-01-01')
    press(/^save$/i)
    expect(screen.getByRole('alert').textContent).toBe('Pick today or a later day.')
    type(/know by this date/i, '2999-01-01')
    expect(screen.queryByText('Pick today or a later day.')).toBeNull()
  })

  it('a new sign-in email has to look like one', () => {
    open(<EmailAddressSheet email="old@example.com" onClose={vi.fn()} />)
    type(/new email/i, 'nonsense')
    refused(/send confirmation/i, 'Enter a valid email address.')
  })

  it('the profile needs a first and a last name', () => {
    open(<ProfileModal isOpen onClose={vi.fn()} onUpdate={vi.fn()} user={{ id: 'u1', first_name: '', last_name: '', email: 'a@example.com' } as never} />)
    refused(/save changes/i, 'Add your first name.')
    type(/first name/i, 'Ada')
    refused(/save changes/i, 'Add your last name.')
    expect(supabaseMock.from.mock.calls.filter((c) => c[0] === 'users')).toHaveLength(0)
  })
})

describe('required fields', () => {
  it('a to-do needs a title, and a date once "On a date" is picked', () => {
    open(<TodoFormModal tripId="trip-1" editing={null} onClose={vi.fn()} />)
    refused(/add to-do/i, 'Add a title.')
    type(/^title/i, 'Buy lift passes')
    type(/^when/i, 'date')
    refused(/add to-do/i, 'Choose a date.')
  })

  it('a follow-up to-do needs to say what to do', () => {
    open(<AddTodoSheet isOpen onClose={vi.fn()} tripId="trip-1" section={{ id: 's1', title: 'Stay' } as never} winnerTitle="Chalet" participants={[]} />)
    type(/what needs doing/i, ' ')
    refused(/add to-do/i, 'Say what needs doing.')
  })

  it('an event needs a title and a date', async () => {
    open(<EventEditorSheet isOpen onClose={vi.fn()} trip={tripRow as unknown as Trip} event={null} defaultDate="2027-01-10" />)
    // the button spins until it knows what this person may do
    await waitFor(() => expect(screen.getByRole('button', { name: /add event/i }).getAttribute('aria-disabled')).toBeNull())
    refused(/add event/i, 'Add a title.')
    type(/^title/i, 'Lunch')
    type(/^date/i, '')
    refused(/add event/i, 'Pick a date.')
  })

  it('an announcement needs a title, a body and an end day', () => {
    open(<AdminAnnouncementsTab />)
    press(/new announcement/i)
    refused(/^publish$/i, 'Add a title.')
    type(/^title/i, 'Hello')
    refused(/^publish$/i, 'Write the announcement.')
    type(/^body/i, 'Words')
    type(/ends on/i, '')
    refused(/^publish$/i, 'Choose the day it ends.')
  })
})

describe('limits in the Add to plan checks', () => {
  const question = { ...emptyQuestion('GBP'), title: 'Stay', optionsText: 'A\nB' }

  it('a happening needs a title and a day, and a cost of 0 or more (pennies allowed)', () => {
    const h = emptyHappening('2027-01-10', 'GBP')
    expect(validateHappening(h)).toBe('What is happening? Add a title.')
    expect(validateHappening({ ...h, title: 'Dinner', day: '' })).toBe('Pick a day.')
    expect(validateHappening({ ...h, title: 'Dinner', costAmount: '-1' })).toBe('Enter the amount without a minus sign.')
    expect(validateHappening({ ...h, title: 'Dinner', costAmount: '12.50' })).toBeNull()
    expect(buildEventInsert({ ...h, title: 'Dinner' }, 't', 'u').event_date).toBe('2027-01-10')
  })

  it('option prices cannot be negative, for a group choice or an own choice', () => {
    for (const shape of ['vote', 'personal'] as const) {
      const v = { ...question, shape, prices: { b: '-1' } }
      expect(validateQuestion(v)).toBe('B: Enter the amount without a minus sign.')
      expect(questionProblemField(v)).toBe('add-price-1')
    }
  })

  it('nights are whole and 1 or more, even before a price is typed', () => {
    for (const nights of ['0', '1.5']) {
      const v = { ...question, basis: 'per_night' as const, nights }
      expect(validateQuestion(v)).toBe('Nights must be a whole number, 1 or more.')
      expect(questionProblemField(v)).toBe('add-nights')
    }
  })
})
