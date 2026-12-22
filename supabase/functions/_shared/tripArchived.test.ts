import { assertEquals, assertRejects } from 'jsr:@std/assert@1'
import { AiCallError } from './aiError.ts'
import { ARCHIVED_TRIP_MESSAGE, refuseArchivedTrip } from './tripArchived.ts'

const db = (row: unknown, error: unknown = null) => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: row, error }) }) }) }) })

Deno.test('the AI entry points refuse an archived trip with a plain message', async () => {
  const e = await assertRejects(() => refuseArchivedTrip(db({ archived_at: '2027-01-01T00:00:00Z' }), 't'), AiCallError)
  assertEquals([e.message, e.status], [ARCHIVED_TRIP_MESSAGE, 403])
})

Deno.test('a live trip, or a database without the column, goes through', async () => {
  await refuseArchivedTrip(db({ archived_at: null }), 't')
  await refuseArchivedTrip(db(null, { code: '42703' }), 't')
})

Deno.test('ingest, parse-receipt and reorganize-plan ask before they spend anything', () => {
  for (const name of ['ingest', 'parse-receipt', 'reorganize-plan']) {
    const code = Deno.readTextFileSync(new URL(`../${name}/index.ts`, import.meta.url))
    const at = code.indexOf('await refuseArchivedTrip(')
    assertEquals([name, at > 0 && at < code.indexOf('withAiBudget(', at) && (name === 'parse-receipt' || at < code.indexOf('await consumeRateLimit('))], [name, true])
  }
})
