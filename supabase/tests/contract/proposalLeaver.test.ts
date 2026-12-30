/**
 * Somebody who has LEFT a trip and their own assistant suggestion, written straight to the table (review 191, note 5). The update rule on ai_proposals has no
 * membership test ("creator or organizer"), so what stops them is the view rule: a filtered update reads the row first, and only somebody on the trip reads it.
 * Every update the client library sends is filtered. (The three functions are 20261230150000's own, covered by its rehearsal and the round 4 write probe.)
 * NOT covered here: an update with no filter at all, which the client library cannot be relied on to prevent and this stand-in does not offer.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { ANNA, BEN, ORG, buildWorld, sb, seedTrip, one } from './world'

beforeAll(buildWorld)

const WRITES: Record<string, unknown> = {
  applied_keys: [{ key: 'x', at: '2026-01-01T00:00:00Z' }],
  status: 'approved',
  reviewed_by: ANNA,
  applied_at: '2026-01-01T00:00:00Z',
  actions: [{ kind: 'changed' }],
  source_text: 'changed',
  created_by: BEN,
}

const row = (id: string) => one<Record<string, unknown>>(`select to_jsonb(a) as j from public.ai_proposals a where id = $1`, [id]).then((r) => r.j)

async function suggestion() {
  const trip = await seedTrip([ANNA, BEN])
  const { id } = await one<{ id: string }>(`insert into public.ai_proposals (trip_id, created_by, actions) values ($1, $2, '[]'::jsonb) returning id`, [trip, ANNA])
  return { trip, id }
}

async function leave(trip: string) {
  await sb.admin(`begin`)
  await sb.admin(`select set_config('app.trip_lifecycle', '1', true)`)
  await sb.admin(`update public.trip_participants set active = false, left_at = now() where trip_id = $1 and user_id = $2`, [trip, ANNA])
  await sb.admin(`commit`)
}

describe('somebody who left and their own assistant suggestion, by a direct table update', () => {
  it('is taken while they are on the trip (so the refusals below mean something)', async () => {
    const { id } = await suggestion()
    sb.signIn(ANNA)
    const r = await sb.from('ai_proposals').update({ applied_keys: WRITES.applied_keys }).eq('id', id)
    expect(r.error).toBeNull()
    expect((await row(id)).applied_keys).toEqual(WRITES.applied_keys)
  })

  it.each(Object.keys(WRITES))('writes nothing to %s once they have left, filtered by id or by themselves', async (column) => {
    const { trip, id } = await suggestion()
    await leave(trip)
    const before = await row(id)
    sb.signIn(ANNA)
    await sb.from('ai_proposals').update({ [column]: WRITES[column] }).eq('id', id)
    await sb.from('ai_proposals').update({ [column]: WRITES[column] }).eq('id', id).select()
    await sb.from('ai_proposals').update({ [column]: WRITES[column] }).eq('created_by', ANNA)
    expect(await row(id)).toEqual(before)
  })

  it('cannot read it back or write it again with an upsert', async () => {
    const { trip, id } = await suggestion()
    await leave(trip)
    const before = await row(id)
    sb.signIn(ANNA)
    expect((await sb.from('ai_proposals').select('id').eq('id', id)).data).toEqual([])
    await sb.from('ai_proposals').upsert({ id, trip_id: trip, created_by: ANNA, actions: [], status: 'approved' })
    expect(await row(id)).toEqual(before)
    // an organiser on the trip still writes it
    sb.signIn(ORG)
    expect((await sb.from('ai_proposals').update({ status: 'rejected' }).eq('id', id)).error).toBeNull()
    expect((await row(id)).status).toBe('rejected')
  })
})
