/** The view of the Plan a person chose, kept for this session and this trip, so coming back finds it. A link to a question or item still wins. */
import type { PlanLens } from './questionsModel'

const key = (userId: string | undefined, tripId: string) => `trips.plan-view:${userId ?? ''}:${tripId}`

export function readPlanView(userId: string | undefined, tripId: string): PlanLens | null {
  try {
    const v = window.sessionStorage.getItem(key(userId, tripId))
    return v === 'questions' || v === 'days' || v === 'map' ? v : null
  } catch {
    return null
  }
}

export function keepPlanView(userId: string | undefined, tripId: string, view: PlanLens): void {
  try {
    window.sessionStorage.setItem(key(userId, tripId), view)
  } catch {
    /* storage blocked: the view is simply not remembered */
  }
}
