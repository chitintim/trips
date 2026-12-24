/**
 * Security review 122 through the app's own transport: every call it changed or added, with the argument names and the row shapes the app uses.
 * A file of its own: the new functions have no call site in the app yet (those are the app's hand-off).
 */
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/lib/supabase', async () => {
  const { clientProxy } = await import('./world')
  return { supabase: clientProxy }
})

import { acceptInvitation } from '../../../src/features/auth/lib/acceptInvitation'
import { ANNA, BEN, CAT, DAN, ORG, OUTSIDER, buildWorld, one, sb, seedTrip, uuid } from './world'

beforeAll(buildWorld)

const rows = async (fn: string, args: Record<string, unknown>) => ((await sb.rpc(fn, args)).data ?? []) as Array<Record<string, unknown>>
const add = (trip: string, user: string) => sb.admin(`insert into public.trip_participants(trip_id, user_id, role) values ($1, $2, 'participant')`, [trip, user])
const joined = async (trip: string, user: string) => (await one<{ n: number }>(`select count(*)::int n from public.trip_joins where trip_id = $1 and user_id = $2 and ended_at is null`, [trip, user])).n

describe('review 122: joining, leaving and places, as the app calls them', () => {
  it('accepting an invitation in the app is joining, whichever kind it is; a refusal is not', async () => {
    const trip = await seedTrip([])
    sb.signIn(ORG)
    const link = await sb.rpc('create_trip_invitation', { p_trip_id: trip })
    const code = (link.data as Array<{ code: string }>)[0]?.code ?? (link.data as { code: string }).code
    sb.signIn(ANNA)
    expect(await acceptInvitation(code)).toEqual({ tripId: trip })
    expect(await joined(trip, ANNA)).toBe(1)

    const single = uuid()
    await sb.admin(`insert into public.invitations(code, created_by, trip_id, max_uses) values ($1, $2, $3, 1)`, [single.slice(0, 8).toUpperCase(), ORG, trip])
    sb.signIn(BEN)
    expect(await acceptInvitation(single.slice(0, 8))).toEqual({ tripId: trip })
    expect(await joined(trip, BEN)).toBe(1)

    await add(trip, CAT)
    sb.signIn(CAT)
    expect((await sb.from('trip_participants').update({ confirmation_status: 'declined' }).eq('trip_id', trip).eq('user_id', CAT)).error).toBeNull()
    expect(await joined(trip, CAT)).toBe(0)
    expect((await sb.rpc('leave_trip', { p_trip_id: trip })).error).toBeNull()
    sb.reset()
  })

  it('a late "going" gives no codes until the organiser gives the place; the people of a trip come by name', async () => {
    const trip = await seedTrip([ANNA, DAN])
    sb.signIn(ORG)
    await sb.rpc('save_trip_essential', { p_trip_id: trip, p_item: { kind: 'door', label: 'Door', value: '8812' }, p_client_id: uuid() })
    await sb.admin(`update public.trips set confirmation_enabled = true, confirmation_deadline = now() - interval '3 days' where id = $1`, [trip])
    sb.signIn(ANNA)
    expect((await sb.from('trip_participants').update({ confirmation_status: 'confirmed' }).eq('trip_id', trip).eq('user_id', ANNA)).error).toBeNull()
    expect((await sb.rpc('get_trip_essentials', { p_trip_id: trip })).data).toBeNull()
    expect(await rows('get_unplaced_people', { p_trip_id: trip })).toEqual([{ user_id: ANNA }]) // RETURNS TABLE(user_id): an object a row, even with one column
    expect((await sb.rpc('grant_trip_place', { p_trip_id: trip, p_user_id: ANNA })).error?.hint).toBe('not_organizer')
    sb.signIn(ORG)
    expect((await sb.rpc('grant_trip_place', { p_trip_id: trip, p_user_id: ANNA })).data).toBe(true)
    sb.signIn(ANNA)
    expect(((await sb.rpc('get_trip_essentials', { p_trip_id: trip })).data as unknown[]).length).toBe(1)

    const people = await rows('get_trip_people', { p_trip_id: trip })
    expect(Object.keys(people[0]).sort()).toEqual(['avatar_data', 'avatar_url', 'first_name', 'full_name', 'last_name', 'on_trip', 'user_id'])
    expect(people.map((p) => p.user_id).sort()).toEqual([ORG, ANNA, DAN].sort())
    sb.signIn(OUTSIDER)
    expect((await sb.rpc('get_trip_people', { p_trip_id: trip })).error?.hint).toBe('not_on_trip')
    sb.reset()
  })

  it('the stand-in answers each kind of return type as PostgREST does', async () => {
    await sb.admin(`create or replace function public._shape_table() returns table (user_id int) language sql as 'values (1), (2)'`)
    await sb.admin(`create or replace function public._shape_out(out n int) language sql as 'select 1'`)
    await sb.admin(`create or replace function public._shape_setof() returns setof int language sql as 'values (1), (2)'`)
    await sb.admin(`create or replace function public._shape_scalar() returns int language sql as 'select 1'`)
    await sb.admin(`create or replace function public._shape_void() returns void language sql as 'select'`)
    await sb.admin(`grant execute on function public._shape_table(), public._shape_out(), public._shape_setof(), public._shape_scalar(), public._shape_void() to authenticated`)
    sb.signIn(ORG)
    const answer = async (name: string) => (await sb.rpc(name)).data
    expect(await answer('_shape_table')).toEqual([{ user_id: 1 }, { user_id: 2 }])
    expect(await answer('_shape_out')).toEqual({ n: 1 })
    expect(await answer('_shape_setof')).toEqual([1, 2])
    expect(await answer('_shape_scalar')).toBe(1)
    expect(await answer('_shape_void')).toBeNull()
    for (const n of ['table', 'out', 'setof', 'scalar', 'void']) await sb.admin(`drop function public._shape_${n}()`)
    sb.reset()
  })

  it('the addable list offers only people who are on a shared trip by their own action', async () => {
    const shared = await seedTrip([ANNA])
    await add(shared, CAT) // only added, and never anything of their own
    const other = await seedTrip([])
    sb.signIn(ORG)
    const offered = (await rows('list_addable_people', { p_trip_id: other })).map((r) => r.id)
    expect(offered).toContain(ANNA)
    expect(offered).not.toContain(CAT)
    sb.reset()
  })
})
