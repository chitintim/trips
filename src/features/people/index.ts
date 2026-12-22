import { PeopleTab } from './components/PeopleTab'

export { PeopleTab } from './components/PeopleTab'
export { ParticipantList } from './components/ParticipantList'
export { DependencyGraph } from './components/DependencyGraph'
export { WaitlistPanel } from './components/WaitlistPanel'
export { StatusModal } from './components/StatusModal'
export { ConfirmationSettingsSheet } from './components/ConfirmationSettingsSheet'
export { TravelDetailsSheet } from './components/TravelDetailsSheet'
export { ManageParticipantSheet } from './components/ManageParticipantSheet'
export type { TravelDetailsSheetProps } from './components/TravelDetailsSheet'
export * from './lib/travelDetails'
export * from './lib/dependencyGraph'
export * from './lib/waitlist'
export * from './lib/useWaitlistOffer'

/** Tab config for TripDetail's tab list. */
export const peopleTabConfig = {
  tabId: 'people',
  label: 'People',
  Component: PeopleTab,
}
