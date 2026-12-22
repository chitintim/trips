// Run with: deno test supabase/functions/_shared/cronAuth.test.ts
import { assert, assertEquals, assertFalse } from 'jsr:@std/assert@1'
import { isCronCaller, safeEqual } from './cronAuth.ts'

const SERVICE = 'service-key-for-tests'
const NAME = 'refresh_fx_rates_cron_secret'
const SECRET = 'a-made-up-cron-secret'

/** A database holding the given app_secrets rows; records which names were asked for. */
function fakeDb(rows: Record<string, string>, asked: string[] = []) {
  return {
    from: (table: string) => ({
      select: () => ({
        eq: (_column: string, name: string) => ({
          maybeSingle: () => {
            asked.push(`${table}:${name}`)
            return Promise.resolve({ data: name in rows ? { value: rows[name] } : null })
          },
        }),
      }),
    }),
    // deno-lint-ignore no-explicit-any
  } as any
}

const req = (headers: Record<string, string> = {}) => new Request('http://x/functions/v1/refresh-fx-rates', { method: 'POST', headers })
const check = (headers: Record<string, string>, rows: Record<string, string> = { [NAME]: SECRET }, serviceRoleKey: string | null = SERVICE) =>
  isCronCaller(req(headers), { db: fakeDb(rows), serviceRoleKey, secretName: NAME })

Deno.test('cron auth: the service key as bearer, or the named secret in x-cron-secret', async () => {
  assert(await check({ Authorization: `Bearer ${SERVICE}` }))
  assert(await check({ 'x-cron-secret': SECRET }))
  // what pg_cron sends: any project JWT to pass the platform, plus the secret
  assert(await check({ Authorization: 'Bearer the-public-anon-key', 'x-cron-secret': SECRET }))
})

Deno.test('cron auth: the public anon key alone is refused (the fault that stopped the exchange rates)', async () => {
  assertFalse(await check({ Authorization: 'Bearer the-public-anon-key' }))
  assertFalse(await check({}))
})

Deno.test('cron auth: a wrong, empty or missing secret is refused; another function\'s secret does not work', async () => {
  assertFalse(await check({ 'x-cron-secret': 'wrong' }))
  assertFalse(await check({ 'x-cron-secret': SECRET }, {}))
  assertFalse(await check({ 'x-cron-secret': 'x' }, { [NAME]: '' }))
  const asked: string[] = []
  assertFalse(await isCronCaller(req({ 'x-cron-secret': 'other' }), { db: fakeDb({ auto_chase_cron_secret: 'other' }, asked), serviceRoleKey: SERVICE, secretName: NAME }))
  assertEquals(asked, [`app_secrets:${NAME}`])
})

Deno.test('cron auth: with no service key configured, an empty bearer never matches', async () => {
  assertFalse(await check({ Authorization: 'Bearer ' }, {}, null))
  assertFalse(await check({ Authorization: 'Bearer ' }, {}, ''))
})

Deno.test('safeEqual: equal only when every byte and the length match', () => {
  assert(safeEqual('abc', 'abc'))
  assertFalse(safeEqual('abc', 'abd'))
  assertFalse(safeEqual('abc', 'abcd'))
})
