// The ids the model is allowed to point at: the ones in the snapshot we gave it. Anything else it writes is invented (or
// planted by text in the pasted context) and the action is dropped. Pure, so it is unit-tested.

/** Items (sections + options + timeline events) and bytes the snapshot may hold before the plan is "too big to tidy in one go". */
export const MAX_SNAPSHOT_ITEMS = 400
export const MAX_SNAPSHOT_BYTES = 120 * 1024

export interface SnapshotIds {
  sections: Set<string>
  options: Set<string>
  events: Set<string>
}

interface SnapshotShape {
  sections: Array<{ id?: unknown; options?: Array<{ id?: unknown }> }>
  timeline_summary: Array<{ id?: unknown }>
}

const norm = (v: unknown): string | null => (typeof v === 'string' && v ? v.toLowerCase() : null)

export function snapshotIds(snapshot: SnapshotShape): SnapshotIds {
  const ids: SnapshotIds = { sections: new Set(), options: new Set(), events: new Set() }
  for (const s of snapshot.sections) {
    const sid = norm(s.id)
    if (sid) ids.sections.add(sid)
    for (const o of s.options ?? []) {
      const oid = norm(o.id)
      if (oid) ids.options.add(oid)
    }
  }
  for (const e of snapshot.timeline_summary) {
    const eid = norm(e.id)
    if (eid) ids.events.add(eid)
  }
  return ids
}

export function snapshotItemCount(snapshot: SnapshotShape): number {
  return snapshot.sections.reduce((n, s) => n + 1 + (s.options?.length ?? 0), 0) + snapshot.timeline_summary.length
}

export function isIdKnown(set: Set<string>, value: unknown): boolean {
  const v = norm(value)
  return v !== null && set.has(v)
}

/** A section reference is either a real section id from the snapshot or `ref:<key>` of a create_section earlier in the same answer. */
function sectionRefKnown(value: unknown, known: SnapshotIds, sectionKeys: Set<string>): boolean {
  if (typeof value !== 'string') return false
  if (value.startsWith('ref:')) return sectionKeys.has(value.slice(4))
  return isIdKnown(known.sections, value)
}

/**
 * True when every id an action points at is one we gave the model (or a ref to its own earlier create_section).
 * Fields that are new things (create_event, create_expense_draft, create_section) point at nothing existing and always pass.
 * A delete_request can only name an event or an option from the snapshot (it has no bookings, expenses or checklist items).
 */
export function referencedIdsAreKnown(action: Record<string, unknown>, known: SnapshotIds, sectionKeys: Set<string>): boolean {
  switch (action.type) {
    case 'create_option': return sectionRefKnown(action.section_id, known, sectionKeys)
    case 'create_booking_draft': return action.option_id == null || isIdKnown(known.options, action.option_id)
    case 'update_event': return isIdKnown(known.events, action.event_id)
    case 'update_option': return isIdKnown(known.options, action.option_id)
    case 'update_section': return isIdKnown(known.sections, action.section_id)
    case 'move_option': return isIdKnown(known.options, action.option_id) && sectionRefKnown(action.to_section_id, known, sectionKeys)
    case 'delete_request':
      return action.entity_type === 'event' ? isIdKnown(known.events, action.entity_id) : action.entity_type === 'option' ? isIdKnown(known.options, action.entity_id) : false
    default: return true
  }
}
