// @vitest-environment happy-dom
// "Remind people" lists exactly who the card counts as not having answered.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

const person = (user_id: string) => ({ user_id, active: true, confirmation_status: 'confirmed', user: { id: user_id, full_name: user_id } })
const participants = ['Ann', 'Bo', 'Cy'].map(person)
let section: Record<string, unknown>
let votes: Array<{ option_id: string; user_id: string }> = []

vi.mock('../../../hooks/useTripPermissions', () => ({ useTripPermissions: () => ({ canManageTrip: true }) }))
vi.mock('../../../lib/queries/useTrip', () => ({ useTrip: () => ({ data: { id: 't1', status: 'planning', start_date: '2099-03-01', end_date: '2099-03-05' } }), useParticipants: () => ({ data: participants }) }))
vi.mock('../../../lib/queries/usePlanning', () => ({ useSections: () => ({ data: [section] }), useVotes: () => ({ data: votes }), useQuestionPasses: () => ({ passes: [] }) }))
vi.mock('../../../lib/queries/useTimeline', () => ({ useTimeline: () => ({ data: [] }) }))
vi.mock('../../../lib/queries/useBookings', () => ({ useBookings: () => ({ data: [] }) }))
vi.mock('../../../lib/queries/useActions', () => ({ useActions: () => ({ data: [] }) }))
vi.mock('../lib/useQuestionAnswers', () => ({ useQuestionAnswers: () => ({ card: { stage: 'open', shape: 'vote', counts: { total: 3, answered: 0, label: '' } } }) }))
vi.mock('../lib/useDeleteQuestion', () => ({ useDeleteQuestion: () => ({ deleteAvailable: true, isPending: false }) }))
vi.mock('./OptionEditorSheet', () => ({ OptionEditorSheet: () => null }))
vi.mock('./DecideSheet', () => ({ DecideSheet: () => null }))
vi.mock('./MarkBookedSheet', () => ({ MarkBookedSheet: () => null }))
vi.mock('./PutOnPlanSheet', () => ({ PutOnPlanSheet: () => null }))
vi.mock('./SectionEditorSheet', () => ({ SectionEditorSheet: () => null }))
vi.mock('./ReopenDecisionDialog', () => ({ ReopenDecisionDialog: () => null }))
vi.mock('./AddTodoSheet', () => ({ AddTodoSheet: () => null }))
vi.mock('./EveryonesAnswers', () => ({ EveryonesAnswers: () => null }))
vi.mock('../../organizer/components/BookingEditorSheet', () => ({ BookingEditorSheet: () => null }))
vi.mock('../../organizer/components/NudgeDraftSheet', () => ({ NudgeDraftSheet: () => null }))
vi.mock('../../../components/ui', async (orig) => ({ ...(await orig<object>()), useToast: () => ({ showToast: vi.fn() }) }))

import { QuestionManageSheet } from './QuestionManageSheet'

afterEach(cleanup)

const waiting = () => {
  render(<QuestionManageSheet isOpen onClose={() => {}} tripId="t1" sectionId="s1" />)
  fireEvent.click(screen.getByText('Remind people who haven’t answered'))
  return ['Ann', 'Bo', 'Cy'].filter((name) => screen.queryByRole('button', { name: `Remind ${name}` }))
}
const question = (metadata: object, options: object[]) => ({ id: 's1', title: 'Where to?', status: 'open', section_type: 'activity', voting_method: 'single', vote_deadline: null, metadata, options })

describe('who the manage sheet offers to remind', () => {
  it('a vote or an old pick on a removed option is not an answer', () => {
    section = question({}, [
      { id: 'o1', title: 'Chalet', status: 'available', selections: [] },
      { id: 'o2', title: 'Hotel', status: 'cancelled', selections: [{ user_id: 'Bo' }] },
    ])
    votes = [{ option_id: 'o2', user_id: 'Ann' }, { option_id: 'o1', user_id: 'Cy' }]
    expect(waiting()).toEqual(['Ann', 'Bo'])
  })

  it('on an Own choice question a leftover vote is not an answer', () => {
    section = question({ decision_shape: 'personal' }, [{ id: 'o1', title: 'Skis', status: 'available', selections: [{ user_id: 'Bo' }] }])
    votes = [{ option_id: 'o1', user_id: 'Ann' }]
    expect(waiting()).toEqual(['Ann', 'Cy'])
  })
})
