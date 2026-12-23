/** The columns the event editor writes, for a new entry and an edit. */
import { applyEventCost, type EventCostFormValues } from './eventCostForm'
import type { TimelineEventCategory } from '../../../types'
import type { Json } from '../../../types/database.types'

export type EventFieldValues = EventCostFormValues & {
  title: string
  category: TimelineEventCategory
  eventDate: string
  allDay: boolean
  startTime: string
  endTime: string
  location: string
  placeId: string | null
  description: string
  participantIds: string[] | null
}

export function buildEventFields(values: EventFieldValues, existingMetadata: Json | null | undefined) {
  return {
    title: values.title.trim(),
    category: values.category,
    event_date: values.eventDate,
    all_day: values.allDay,
    start_time: values.allDay ? null : values.startTime || null,
    end_time: values.allDay ? null : values.endTime || null,
    location: values.location.trim() || null,
    place_id: values.placeId,
    description: values.description.trim() || null,
    participant_ids: values.participantIds,
    metadata: applyEventCost(existingMetadata, values),
  }
}
