// The model may only point at ids it was given. Pure checks, no network.
import { assertEquals } from 'jsr:@std/assert@1'
import { MAX_SNAPSHOT_BYTES, MAX_SNAPSHOT_ITEMS, referencedIdsAreKnown, snapshotIds, snapshotItemCount } from './snapshotIds.ts'

const S1 = '20000000-0000-4000-8000-000000000001'
const O1 = '30000000-0000-4000-8000-000000000001'
const O2 = '30000000-0000-4000-8000-000000000002'
const E1 = '40000000-0000-4000-8000-000000000001'
const GHOST = '99999999-9999-4999-8999-999999999999'
const snap = { sections: [{ id: S1, options: [{ id: O1 }, { id: O2 }] }], timeline_summary: [{ id: E1 }] }
const known = snapshotIds(snap)
const ok = (a: Record<string, unknown>, keys: string[] = []) => referencedIdsAreKnown(a, known, new Set(keys))

Deno.test('the snapshot knows its sections, options and events (any letter case), and counts its items', () => {
  assertEquals([known.sections.size, known.options.size, known.events.size], [1, 2, 1])
  assertEquals(snapshotItemCount(snap), 4)
  assertEquals(ok({ type: 'update_section', section_id: S1.toUpperCase() }), true)
  assertEquals([MAX_SNAPSHOT_ITEMS, MAX_SNAPSHOT_BYTES], [400, 122880])
})

Deno.test('existing ids must be in the snapshot', () => {
  assertEquals(ok({ type: 'update_option', option_id: O1 }), true)
  assertEquals(ok({ type: 'update_option', option_id: GHOST }), false)
  assertEquals(ok({ type: 'update_option', option_id: S1 }), false) // a section id is not an option id
  assertEquals(ok({ type: 'update_event', event_id: E1 }), true)
  assertEquals(ok({ type: 'update_event', event_id: GHOST }), false)
  assertEquals(ok({ type: 'update_section', section_id: GHOST }), false)
  assertEquals(ok({ type: 'create_booking_draft', option_id: null }), true)
  assertEquals(ok({ type: 'create_booking_draft', option_id: O2 }), true)
  assertEquals(ok({ type: 'create_booking_draft', option_id: GHOST }), false)
  assertEquals(ok({ type: 'update_option', option_id: undefined }), false)
  assertEquals(ok({ type: 'update_option', option_id: 5 }), false)
})

Deno.test('a ref: must name a create_section written earlier in the same answer', () => {
  assertEquals(ok({ type: 'create_option', section_id: S1 }), true)
  assertEquals(ok({ type: 'create_option', section_id: GHOST }), false)
  assertEquals(ok({ type: 'create_option', section_id: 'ref:ski-pack' }), false)
  assertEquals(ok({ type: 'create_option', section_id: 'ref:ski-pack' }, ['ski-pack']), true)
  assertEquals(ok({ type: 'move_option', option_id: O1, to_section_id: 'ref:new' }, ['new']), true)
  assertEquals(ok({ type: 'move_option', option_id: O1, to_section_id: S1 }), true)
  assertEquals(ok({ type: 'move_option', option_id: GHOST, to_section_id: S1 }), false)
  assertEquals(ok({ type: 'move_option', option_id: O1, to_section_id: GHOST }), false)
})

Deno.test('deletes can only name an event or an option from the snapshot', () => {
  assertEquals(ok({ type: 'delete_request', entity_type: 'option', entity_id: O1 }), true)
  assertEquals(ok({ type: 'delete_request', entity_type: 'event', entity_id: E1 }), true)
  assertEquals(ok({ type: 'delete_request', entity_type: 'option', entity_id: E1 }), false)
  assertEquals(ok({ type: 'delete_request', entity_type: 'booking', entity_id: GHOST }), false)
  assertEquals(ok({ type: 'delete_request', entity_type: 'expense', entity_id: O1 }), false)
})

Deno.test('new things point at nothing existing and always pass', () => {
  for (const type of ['create_event', 'create_expense_draft', 'create_section']) assertEquals(ok({ type }), true)
})
