// The plan item whose sheet is open, followed through the live list instead of copied once.
//
// The sheet used to keep a COPY of the item it was opened with, so after "Put it on the plan", an edit or "Mark booked" it went on showing the old
// title, date and actions until it was closed and reopened (and "Put it on the plan" could be pressed twice). Now only a small reference is kept, and the
// item is looked up in the current list every time: it follows edits, and when the thing is deleted (by this person or another) the sheet closes.
import type { PlanItem } from './planItems'

/** What is needed to find an item again, even after it changes kind: an idea that was put on the plan becomes an event that carries the option's id. */
export interface PlanItemRef {
  id: string
  optionId: string | null
  eventId: string | null
}

export function itemRef(item: Pick<PlanItem, 'id' | 'optionId' | 'eventId'>): PlanItemRef {
  return { id: item.id, optionId: item.optionId, eventId: item.eventId }
}

/** The current version of the referenced item, or null when it no longer exists. */
export function resolveSelectedItem(items: PlanItem[], ref: PlanItemRef | null): PlanItem | null {
  if (!ref) return null
  const byId = items.find((i) => i.id === ref.id)
  if (byId) return byId
  // It changed kind (an option became its event): follow the ids it carried.
  if (ref.eventId) {
    const byEvent = items.find((i) => i.eventId === ref.eventId)
    if (byEvent) return byEvent
  }
  if (ref.optionId) {
    const byOption = items.find((i) => i.optionId === ref.optionId)
    if (byOption) return byOption
  }
  return null
}
