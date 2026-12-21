import { assert, assertEquals } from 'jsr:@std/assert@1'
import { AI_ERROR_MESSAGES, AiCallError, codedErrorResponse, type AiErrorCode, type AiFeature } from './aiError.ts'
import { HttpError } from './errors.ts'

const read = async (r: Response) => ({ status: r.status, ...(await r.json()) })

Deno.test('every screen has plain wording for every code, and none borrows the receipt words', () => {
  const codes: AiErrorCode[] = ['unreadable', 'too_large', 'unsupported_type', 'rate_limited', 'busy', 'refused', 'unknown']
  for (const f of ['ingest', 'nudge', 'reorganize'] as AiFeature[]) {
    for (const c of codes) {
      const m = AI_ERROR_MESSAGES[f][c]
      assert(m && m.length > 5, `${f}.${c}`)
      assert(!/receipt|scan/i.test(m), `${f}.${c} must not talk about receipts or scanning: ${m}`)
    }
  }
})

Deno.test('a default-worded error is re-worded for the screen; a custom sentence is kept; the default screen is the receipt', async () => {
  assertEquals((await read(codedErrorResponse(new AiCallError('busy'), 'reorganize'))).error, 'The assistant is busy right now. Please try again in a minute.')
  assertEquals((await read(codedErrorResponse(new AiCallError('busy')))).error, 'The scanner is busy right now. Please try again in a minute.')
  assertEquals((await read(codedErrorResponse(new AiCallError('unreadable', 'x', 'My own words'), 'ingest'))).error, 'My own words')
  assertEquals((await read(codedErrorResponse(new AiCallError('too_large'), 'ingest'))).error, AI_ERROR_MESSAGES.ingest.too_large)
})

Deno.test('the link screen has one unreadable sentence, and other errors keep their status and shape', async () => {
  const r = await read(codedErrorResponse(new AiCallError('unreadable', 'address not public', "Couldn't read that page", 422), 'ingest'))
  assertEquals([r.status, r.code, r.error, r.message], [422, 'unreadable', "Couldn't read that page", "Couldn't read that page"])
  const forbidden = await read(codedErrorResponse(new HttpError("You're not part of this trip.", 403), 'nudge'))
  assertEquals([forbidden.status, forbidden.error], [403, "You're not part of this trip."])
  const unknown = await read(codedErrorResponse(new Error('relation "secret_table" does not exist'), 'nudge'))
  assertEquals([unknown.status, unknown.error.includes('secret_table')], [502, false])
})
