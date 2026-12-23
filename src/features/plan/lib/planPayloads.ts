/** Pure builders for plan rows the Plan screen writes itself. */
import { MATERIALIZE_METADATA_FIELD } from './derivedMilestones'

/** "+ Make it an event" on a derived milestone. */
export function buildMilestoneEvent(tripId: string, userId: string, milestone: { title: string; kind: string; date: string; derivedKey: string }) {
  return {
    trip_id: tripId,
    created_by: userId,
    title: milestone.title,
    category: milestone.kind === 'flight_day' ? ('flight' as const) : milestone.kind === 'accommodation_span' ? ('accommodation' as const) : ('other' as const),
    event_date: milestone.date,
    all_day: true,
    metadata: { [MATERIALIZE_METADATA_FIELD]: milestone.derivedKey },
  }
}

/** One of the starter questions offered on an empty plan. */
export function buildStarterQuestion<T extends string>(q: { title: string; section_type: T }, index: number) {
  return { title: q.title, section_type: q.section_type, status: 'in_progress' as const, order_index: index }
}
