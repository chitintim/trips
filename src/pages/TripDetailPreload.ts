import { preloadWhenIdle } from '../components/ui/preloadWhenIdle'
import {
  PlanTab, MoneySpace, PeopleTab, AddToPlanSheet, ActionsSheet, AnswerFlow, QuestionManageSheet, MarkPaidSheet, SearchSheet, TravelDetailsSheet, ConfirmationSettingsSheet, CreateTripWizard, AddParticipantModal, ProfileModal, OrganizerConsole, AssistantTripSettings,
} from './TripDetailLater'
import { StatusModalLater } from '../features/people/components/StatusModalLater'
import { CalendarLinkSheetLater } from '../features/calendar/CalendarLinkLater'

/** Fetched in this order once the page is idle: the other tabs, then the sheets. */
export const LATER = [
  PlanTab, MoneySpace, PeopleTab,
  // Today's own two sheets first: they are the likeliest first tap.
  StatusModalLater, CalendarLinkSheetLater,
  AddToPlanSheet, ActionsSheet, AnswerFlow, QuestionManageSheet, MarkPaidSheet, SearchSheet, TravelDetailsSheet,
  ConfirmationSettingsSheet, CreateTripWizard, AddParticipantModal, ProfileModal, OrganizerConsole, AssistantTripSettings,
]

// Fetched ahead from Your trips (lib/offline/SavedCopyGate asks for the trip page when idle): the rest comes with it, so a trip opened from there
// still works when the signal goes in between. On a trip the screen itself asks, once it is drawn.
if (typeof window !== 'undefined' && window.location.pathname === import.meta.env.BASE_URL && import.meta.env.MODE !== 'test') preloadWhenIdle(LATER, 0)
