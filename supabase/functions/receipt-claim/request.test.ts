import { assert, assertEquals } from 'jsr:@std/assert@1'
import { parseClaimPost, RATE, withTripZone } from './request.ts'

const T = 'A'.repeat(43)
const LINE = '123e4567-e89b-12d3-a456-426614174000'

Deno.test('parseClaimPost: the four plain actions and peek', () => {
  for (const action of ['peek', 'done', 'not_there', 'undo_done'] as const) assertEquals(parseClaimPost({ t: T, action }), { ok: true, token: T, action })
})

Deno.test('parseClaimPost: toggle needs a line id; on is optional and boolean', () => {
  assertEquals(parseClaimPost({ t: T, action: 'toggle', line_item_id: LINE.toUpperCase() }), { ok: true, token: T, action: 'toggle', lineItemId: LINE, on: null })
  assertEquals(parseClaimPost({ t: T, action: 'toggle', line_item_id: LINE, on: false }), { ok: true, token: T, action: 'toggle', lineItemId: LINE, on: false })
  assertEquals(parseClaimPost({ t: T, action: 'toggle' }).ok, false)
  assertEquals(parseClaimPost({ t: T, action: 'toggle', line_item_id: 'x' }).ok, false)
  assertEquals(parseClaimPost({ t: T, action: 'toggle', line_item_id: LINE, on: 'yes' }).ok, false)
})

Deno.test('parseClaimPost: junk and old payment-confirm actions are refused', () => {
  for (const body of [null, undefined, 'x', [], {}, { t: 'short', action: 'peek' }, { t: T }, { t: T, action: 'confirm' }, { t: T, action: 'not_received' }, { t: T, action: 'set_claims' }, { t: 5, action: 'peek' }]) {
    assertEquals(parseClaimPost(body).ok, false)
  }
})

Deno.test('RATE: reads are looser than a token can legitimately need, writes allow several toggles', () => {
  assert(RATE.tokenWrite.limit >= 20)
  assert(RATE.ipRead.limit >= RATE.tokenRead.limit)
})

Deno.test('withTripZone: a receipt in the answer gets its trip\'s time zone; nothing else changes and a failed look-up is harmless', async () => {
  const body = { state: 'ok', receipt: { editable: true, expense: { trip_id: 't', title: 'x' } } }
  assertEquals(await withTripZone(body, () => Promise.resolve('Asia/Tokyo')), { state: 'ok', receipt: { editable: true, expense: { trip_id: 't', title: 'x', trip_time_zone: 'Asia/Tokyo' } } })
  // a trip with none set is on London time, as in the database
  assertEquals(((await withTripZone(body, () => Promise.resolve(null))).receipt as { expense: { trip_time_zone?: string } }).expense.trip_time_zone, 'Europe/London')
  assertEquals(await withTripZone(body, () => Promise.resolve(undefined)), body)
  assertEquals(await withTripZone(body, () => Promise.reject(new Error('down'))), body)
  assertEquals(await withTripZone({ state: 'invalid' }, () => Promise.reject(new Error('not asked'))), { state: 'invalid' })
})
