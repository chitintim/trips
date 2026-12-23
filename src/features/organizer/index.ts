/**
 * Public surface of the organizer console feature (workstream G, plan §14
 * + §9 bookings tracker). Consumers mount `OrganizerConsole` directly and
 * are responsible for their own organizer-only gating; the component also
 * self-guards regardless (see OrganizerConsole.tsx).
 */
export { OrganizerConsole } from './components/OrganizerConsole'
export type { OrganizerConsoleProps, ConsoleView } from './components/OrganizerConsole'
export { WaitingOnBoard } from './components/WaitingOnBoard'
export { BookingsTracker } from './components/BookingsTracker'
export { PlanNextTripRow } from './components/PlanNextTripRow'
export { BookingEditorSheet } from './components/BookingEditorSheet'
export type { BookingEditorSheetProps } from './components/BookingEditorSheet'
export { ActivityFeedPanel } from './components/ActivityFeedPanel'
export { EmailsPanel } from './components/EmailsPanel'
export { ChaseSettingsSheet } from './components/ChaseSettingsSheet'
export type { ChaseSettingsSheetProps } from './components/ChaseSettingsSheet'
export { RemindersOffCard } from './components/RemindersOffCard'
export { LeftoverNoticeCard } from './components/LeftoverNoticeCard'
export type { LeftoverNoticeCardProps } from './components/LeftoverNoticeCard'
export { NudgeDraftSheet } from './components/NudgeDraftSheet'
export type { NudgeDraftSheetProps } from './components/NudgeDraftSheet'

// Activity logging helper — usable by every feature (typed verbs), see
// lib/activity.ts header for the coordinator's wiring list.
export { useTripActivityLog, renderActivity, describeNotificationKind } from './lib/activity'
export type { ActivityVerb, ActivityEntity, LogActivityInput, RenderedActivity, NotificationKindInfo } from './lib/activity'

// Pure libs (blockers computation, chase settings contract).
export { computeBlockers, todoToBlocker, lastRemindedByUser, escalatedUserIds } from './lib/blockers'
export type { Blocker, BlockerKind, PersonBlockers, BlockersBoardData } from './lib/blockers'
export { parseChaseSettings, DEFAULT_SETTINGS as DEFAULT_CHASE_SETTINGS } from './lib/chaseSettings'
export type { ChaseSettings } from './lib/chaseSettings'
export { requestNudgeDraft, NudgeQuotaError } from './lib/nudgeClient'
