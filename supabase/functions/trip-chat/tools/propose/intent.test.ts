// BUG-AI-14 (inactive payer) and BUG-AI-15 (one live card per intent when a turn is retried with slightly different wording).
import { assert, assertEquals } from 'jsr:@std/assert@1'
import { assertRefused, call } from './helpers.ts'
import { intentKey } from './common.ts'
import { ANA, makeCtx, ME, SAM } from './testing.ts'

const todo = (title: string, notes: string | null = null) => ({ title, notes, who: 'me', person_id: null, due: 'none', due_date: null, question_id: null })

Deno.test('add_expense: a payer who has been removed from the trip is refused in words the model can use', async () => {
  const h = makeCtx()
  h.ctx.roster.push({ userId: '10000000-0000-4000-8000-0000000000aa', name: 'Zed', role: 'participant', active: false, confirmationStatus: null })
  const r = await call('propose_add_expense', {
    description: 'Taxis', amount: '40.00', currency: 'GBP', paid_by: '10000000-0000-4000-8000-0000000000aa', split_between: [ME, SAM], custom_split: null, date: null, category: 'transport',
  }, h)
  assertRefused(r, h, /Zed has been removed from the trip/)
})

Deno.test('intentKey: the same intent worded slightly differently has the same key, a different intent does not', () => {
  const a = { description: 'Taxis', amount_minor: 4000, currency: 'GBP', paid_by: ME, payment_date: '2026-11-17', splits: [1] }
  assertEquals(intentKey('add_expense', a), intentKey('add_expense', { ...a, description: '  taxis ', splits: [2], category: 'food' }))
  assert(intentKey('add_expense', a) !== intentKey('add_expense', { ...a, amount_minor: 4100 }))
  assert(intentKey('add_expense', a) !== intentKey('add_todo', a))
  assertEquals(intentKey('add_todo', { title: 'Book ferry', notes: 'a', mode: 'person', person_id: ANA }), intentKey('add_todo', { title: 'book  ferry', notes: 'b', mode: 'person', person_id: ANA }))
})

Deno.test('a retried turn that proposes the same to-do with different notes does not make a second live card', async () => {
  const first = makeCtx()
  const a = await call('propose_add_todo', todo('Book ferry', 'before Friday'), first)
  const second = makeCtx({ tables: first.db.tables }) // the retry: a new context, the same turn id, the same stored rows
  const b = await call('propose_add_todo', todo('Book ferry', 'ask Sam'), second)
  assertEquals((b.content as { action_id: string }).action_id, (a.content as { action_id: string }).action_id)
  assertEquals((b.content as { already_proposed?: boolean }).already_proposed, true)
  assertEquals((first.db.tables.chat_actions ?? []).length, 1)
})
