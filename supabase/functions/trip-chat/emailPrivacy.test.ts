/**
 * Review 115 section 2.2: an email address is for the person themself, their organisers and site admins. What the functions read with the
 * asker's own sign-in (and hand to a model, or to another person) never includes one.
 */
import { assert, assertEquals } from 'jsr:@std/assert@1'
import { loadTripAndRoster } from './context.ts'
import { baseDb, fakeClient, IDS } from './tools/read/testing.ts'

Deno.test('the roster never asks for an address, names somebody without one "Someone" and offers a deleted account for nothing', async () => {
  const d = baseDb()
  d.tables.trip_participants = [
    { trip_id: IDS.trip, user_id: IDS.sam, role: 'organizer', active: true, user: { full_name: 'Sam', email: 'sam@invalid.example', deleted_at: null } },
    { trip_id: IDS.trip, user_id: IDS.ana, role: 'participant', active: true, user: { full_name: null, email: 'ana@invalid.example', deleted_at: null } },
    { trip_id: IDS.trip, user_id: IDS.ben, role: 'participant', active: true, user: { full_name: 'Deleted member', email: null, deleted_at: '2026-11-01T00:00:00Z' } },
  ]
  d.tables.users = [{ id: IDS.ana, full_name: null, email: 'ana@invalid.example', role: 'admin' }]
  d.missingColumns = { users: ['email'] }
  d.rpc = { is_admin: () => ({ data: true, error: null }) }
  const selects: string[] = []
  const client = fakeClient(d)
  type Query = { select: (cols?: string) => unknown }
  const wrapped = client as unknown as { from: (t: string) => Query }
  const from = wrapped.from.bind(client)
  wrapped.from = (t: string) => {
    const q = from(t)
    const select = q.select.bind(q)
    q.select = (cols?: string) => { selects.push(`${t}: ${cols}`); return select(cols) }
    return q
  }
  const { roster, viewer } = await loadTripAndRoster(client, IDS.trip, IDS.ana)
  assertEquals(roster.map((p) => [p.name, p.active]), [['Sam', true], ['Someone', true], ['Deleted member', false]])
  assertEquals([viewer.name, viewer.isSiteAdmin], ['Someone', true])
  assert(selects.length >= 3 && selects.every((s) => !s.includes('email')), selects.join(' | '))
  assert(selects.some((s) => s === 'users: full_name'), 'the site role is not read from the row')
  assert(!JSON.stringify([roster, viewer]).includes('invalid.example'))
})

Deno.test('the nudge draft reads no address', async () => {
  const src = await Deno.readTextFile(new URL('../nudge-draft/index.ts', import.meta.url))
  assert(!/from\('users'\)\s*\.select\('[^']*email/.test(src))
  assert(!src.includes('.email'))
})
