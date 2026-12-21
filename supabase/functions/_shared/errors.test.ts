import { assertEquals } from 'jsr:@std/assert@1'
import { errorResponse, ForbiddenError, GENERIC_ERROR_MESSAGE, HttpError, NotFoundError, UnauthorizedError, ValidationError } from './errors.ts'
import { requireTripParticipant, requireUser } from './supabaseClients.ts'
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2'

const read = async (r: Response) => ({ status: r.status, ...(await r.json()) })

Deno.test('known errors keep their status and plain message', async () => {
  assertEquals(await read(errorResponse(new UnauthorizedError('Please sign in again.'))), { status: 401, success: false, error: 'Please sign in again.' })
  assertEquals((await read(errorResponse(new ForbiddenError("You're not part of this trip.")))).status, 403)
  assertEquals((await read(errorResponse(new NotFoundError('Trip not found')))).status, 404)
  assertEquals((await read(errorResponse(new ValidationError('Choose a trip first.')))).status, 422)
  assertEquals((await read(errorResponse(new HttpError('Too long', 400)))).status, 400)
})

Deno.test('anything unexpected is a 500 with one fixed sentence: no table names, no provider text', async () => {
  for (const e of [new Error('relation "expenses" does not exist'), new TypeError('x is undefined'), 'a string', null, { code: '42P01' }]) {
    const r = await read(errorResponse(e))
    assertEquals([r.status, r.error], [500, GENERIC_ERROR_MESSAGE])
  }
})

Deno.test('no sign-in is a 401; a person who is not on the trip is a 403; a failed membership check is not their fault (plain Error -> 500)', async () => {
  const noUser = { auth: { getUser: () => Promise.resolve({ data: { user: null }, error: { message: 'jwt expired' } }) } } as unknown as SupabaseClient
  let e: unknown
  try { await requireUser(noUser) } catch (x) { e = x }
  assertEquals([e instanceof UnauthorizedError, (e as HttpError).status], [true, 401])
  const rpc = (answer: { data: unknown; error: unknown }) => ({ rpc: () => Promise.resolve(answer) }) as unknown as SupabaseClient
  try { await requireTripParticipant(rpc({ data: false, error: null }), 't', 'u') } catch (x) { e = x }
  assertEquals([e instanceof ForbiddenError, (e as HttpError).status], [true, 403])
  try { await requireTripParticipant(rpc({ data: null, error: { message: 'boom' } }), 't', 'u') } catch (x) { e = x }
  assertEquals([e instanceof HttpError, (await read(errorResponse(e))).status], [false, 500])
  await requireTripParticipant(rpc({ data: true, error: null }), 't', 'u') // a member passes
})
