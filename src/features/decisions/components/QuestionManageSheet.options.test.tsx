// @vitest-environment happy-dom
// An organiser can reach an option of an OPEN question from "Manage question", and so edit or delete it (before, only a plan entry led to the editor).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

const section = {
  id: 's1', title: 'Where are we staying?', status: 'open', section_type: 'accommodation', metadata: {}, vote_deadline: null,
  options: [{ id: 'o1', title: 'Chalet', status: 'available', selections: [] }],
}
let stage = 'open'

vi.mock('../../../hooks/useTripPermissions', () => ({ useTripPermissions: () => ({ canManageTrip: true }) }))
vi.mock('../../../lib/queries/useTrip', () => ({ useTrip: () => ({ data: { id: 't1', status: 'planning', start_date: '2099-03-01', end_date: '2099-03-05' } }), useParticipants: () => ({ data: [] }) }))
vi.mock('../../../lib/queries/usePlanning', () => ({ useSections: () => ({ data: [section] }), useVotes: () => ({ data: [] }), useQuestionPasses: () => ({ passes: [] }) }))
vi.mock('../../../lib/queries/useTimeline', () => ({ useTimeline: () => ({ data: [] }) }))
vi.mock('../../../lib/queries/useBookings', () => ({ useBookings: () => ({ data: [] }) }))
vi.mock('../../../lib/queries/useActions', () => ({ useActions: () => ({ data: [] }) }))
vi.mock('../lib/useQuestionAnswers', () => ({ useQuestionAnswers: () => ({ card: { stage, shape: 'vote', counts: { total: 0, answered: 0, label: '' } } }) }))
vi.mock('../lib/useDeleteQuestion', () => ({ useDeleteQuestion: () => ({ deleteAvailable: true, isPending: false }) }))
vi.mock('./OptionEditorSheet', () => ({ OptionEditorSheet: (p: { isOpen: boolean; option: { title: string } | null }) => (p.isOpen && p.option ? <p>editing {p.option.title}</p> : null) }))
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

afterEach(() => {
  cleanup()
  stage = 'open'
})

describe('options on the manage sheet', () => {
  it('an open question lists its options, and one opens in the editor (which has Delete)', () => {
    render(<QuestionManageSheet isOpen onClose={() => {}} tripId="t1" sectionId="s1" />)
    fireEvent.click(screen.getByRole('button', { name: 'Edit or delete Chalet' }))
    expect(screen.getByText('editing Chalet')).toBeTruthy()
  })

  it('a decided question does not', () => {
    stage = 'decided'
    render(<QuestionManageSheet isOpen onClose={() => {}} tripId="t1" sectionId="s1" />)
    expect(screen.queryByRole('button', { name: 'Edit or delete Chalet' })).toBeNull()
  })
})
