/**
 * What the trip page draws only when asked: the other three tabs and the sheets. Their code is not part of opening a trip; it is fetched once the
 * page is idle (or on the tap, with a skeleton of the right shape). Imported from the files themselves: a feature's index pulls in the rest of it.
 */
import { laterPart, laterSheet, preloadWhenIdle } from '../components/ui/later'
import { AddToPlanSheet } from '../features/plan/later'

export { AddToPlanSheet }

export const PlanTab = laterPart(() => import('../features/plan/components/PlanTab').then((m) => m.PlanTab))
export const MoneySpace = laterPart(() => import('../features/expenses/money-space/MoneySpace').then((m) => m.MoneySpace))
export const PeopleTab = laterPart(() => import('../features/people/components/PeopleTab').then((m) => m.PeopleTab))
export const OrganizerConsole = laterPart(() => import('../features/organizer/components/OrganizerConsole').then((m) => m.OrganizerConsole))

export const QuickCaptureSheet = laterSheet(() => import('../features/expenses/quick-capture/QuickCaptureSheet').then((m) => m.QuickCaptureSheet), { title: 'Add expense', size: 'sm' })
export const ActionsSheet = laterSheet(() => import('../features/actions/components/ActionsSheet').then((m) => m.ActionsSheet), { title: 'Shared to-dos', size: 'lg' })
export const NewTodoSheet = laterSheet(() => import('../features/actions/components/NewTodoSheet').then((m) => m.NewTodoSheet), { title: 'New to-do' })
export const AnswerFlow = laterSheet(() => import('../features/plan/components/AnswerFlow').then((m) => m.AnswerFlow), { title: 'Your answers', size: 'lg' })
export const QuestionManageSheet = laterSheet(() => import('../features/decisions/components/QuestionManageSheet').then((m) => m.QuestionManageSheet), { title: 'Question' })
export const MarkPaidSheet = laterSheet(() => import('../features/expenses/settle-up/MarkPaidSheet').then((m) => m.MarkPaidSheet), { title: 'Mark as paid', size: 'sm' })
export const SearchSheet = laterSheet(() => import('../features/search/SearchSheet').then((m) => m.SearchSheet), { title: 'Search this trip' })
export const TravelDetailsSheet = laterSheet(() => import('../features/people/components/TravelDetailsSheet').then((m) => m.TravelDetailsSheet), { title: 'Your travel' })
export const ConfirmationSettingsSheet = laterSheet(() => import('../features/people/components/ConfirmationSettingsSheet').then((m) => m.ConfirmationSettingsSheet), { title: 'Replies and places', size: 'lg' })
export const AssistantTripSettings = laterSheet(() => import('../features/chat/components/AssistantTripSettings').then((m) => m.AssistantTripSettings), { title: 'Assistant' })
export const CreateTripWizard = laterSheet(() => import('../features/dashboard/components/CreateTripWizard').then((m) => m.CreateTripWizard), { title: 'Edit trip' })
export const AddParticipantModal = laterSheet(() => import('../components/AddParticipantModal').then((m) => m.AddParticipantModal), { title: 'Add a person' })
export const ProfileModal = laterSheet(() => import('../components/ProfileModal').then((m) => m.ProfileModal), { title: 'Profile' })

/** Fetched in this order once the page is idle: the other tabs, then the sheets. */
export const LATER = [
  PlanTab, MoneySpace, PeopleTab,
  QuickCaptureSheet, AddToPlanSheet, ActionsSheet, NewTodoSheet, AnswerFlow, QuestionManageSheet, MarkPaidSheet, SearchSheet, TravelDetailsSheet,
  ConfirmationSettingsSheet, CreateTripWizard, AddParticipantModal, ProfileModal, OrganizerConsole, AssistantTripSettings,
]

// Fetched ahead from Your trips (lib/offline/SavedCopyGate asks for the trip page when idle): the rest comes with it, so a trip opened from there
// still works when the signal goes in between. On a trip the screen itself asks, once it is drawn.
if (typeof window !== 'undefined' && window.location.pathname === import.meta.env.BASE_URL && import.meta.env.MODE !== 'test') preloadWhenIdle(LATER, 0)
