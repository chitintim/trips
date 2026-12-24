/**
 * Public surface of the Plan feature (UX_REDESIGN.md §2: the unified Plan surface). No screen is named here but the one sheet Today opens,
 * and that one is fetched when first opened: a barrel that names a component carries its code into every page that imports anything from here.
 */
export type { PlanFocus } from './components/PlanTab'
export { AddToPlanSheet } from './later'
export { pickNowNext } from './lib/nowNext'
export type { NowNext, WallClockNow } from './lib/nowNext'

// NOTE: `PlanMapLens` is deliberately NOT re-exported (type only): it pulls
// in react-leaflet/leaflet and is lazy-loaded inside PlanTab — a static
// re-export here would drag leaflet back into the main chunk (same
// exception the places barrel makes for PlaceMapThumb).

export {
  computeQuestionStates,
  computeGroupProgress,
  estimateAnswerMinutes,
  formatEntryCardLabel,
} from './lib/responseState'
export type { ResponseState, QuestionState, QuestionStateInput, GroupProgress } from './lib/responseState'

export type { AddIntent } from './lib/addFlow'

export {
  composePlanItems,
  groupPlanItemsByDate,
  getUndatedItems,
  groupUndatedBySection,
  getOpenVotables,
} from './lib/planItems'
export type {
  PlanItem,
  PlanItemStage,
  PlanItemVoteSummary,
  PlanItemBookingInfo,
  ComposePlanItemsInput,
  ComposePlanItemsResult,
} from './lib/planItems'

export { usePlanItems } from './lib/usePlanItems'
export type { UsePlanItemsResult } from './lib/usePlanItems'
