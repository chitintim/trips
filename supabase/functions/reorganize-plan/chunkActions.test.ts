// A new question and the actions that point at it travel in the same proposal. Pure checks, no network.
import { assertEquals } from 'jsr:@std/assert@1'
import { chunkActions } from './chunkActions.ts'
import { ProposalSchema, ProposedActionSchema } from '../_shared/contracts/aiProposal.ts'

const sec = (key: string) => ({ type: 'create_section', idempotency_key: key })
const opt = (key: string, section: string) => ({ type: 'create_option', idempotency_key: key, section_id: `ref:${section}` })
const move = (key: string, section: string) => ({ type: 'move_option', idempotency_key: key, option_id: 'x', to_section_id: `ref:${section}` })
const plain = (key: string) => ({ type: 'update_option', idempotency_key: key, option_id: 'x' })
const keys = (chunks: Array<Array<{ idempotency_key?: unknown }>>) => chunks.map((c) => c.map((a) => a.idempotency_key))

Deno.test('plain actions are packed in order, size at a time', () => {
  const list = Array.from({ length: 45 }, (_, i) => plain(`p${i}`))
  assertEquals(chunkActions(list, 20).map((c) => c.length), [20, 20, 5])
  assertEquals(chunkActions([], 20), [])
})

Deno.test('a question and everything that refers to it are never split, even at the chunk boundary', () => {
  const list = [...Array.from({ length: 18 }, (_, i) => plain(`p${i}`)), sec('s1'), opt('o1', 's1'), opt('o2', 's1'), move('m1', 's1'), plain('tail')]
  const chunks = chunkActions(list, 20)
  assertEquals(keys(chunks), [Array.from({ length: 18 }, (_, i) => `p${i}`), ['s1', 'o1', 'o2', 'm1', 'tail']])
})

Deno.test('the original order is kept inside a chunk, so the question is applied before its dependants', () => {
  const list = [sec('s1'), plain('a'), opt('o1', 's1'), plain('b'), opt('o2', 's1')]
  assertEquals(keys(chunkActions(list, 2)), [['s1', 'o1', 'o2'], ['a', 'b']])
  assertEquals(keys(chunkActions(list, 5)), [['s1', 'a', 'o1', 'b', 'o2']])
})

Deno.test('two questions stay separate groups, and a group longer than the size stays whole', () => {
  const list = [sec('s1'), ...Array.from({ length: 24 }, (_, i) => opt(`a${i}`, 's1')), sec('s2'), opt('b1', 's2'), plain('z')]
  const chunks = chunkActions(list, 20)
  assertEquals(chunks.map((c) => c.length), [25, 3])
  assertEquals(keys(chunks)[1], ['s2', 'b1', 'z'])
})

Deno.test('a reference to a key that no question defines does not join anything', () => {
  const list = [opt('o1', 'ghost'), plain('a')]
  assertEquals(keys(chunkActions(list, 1)), [['o1'], ['a']])
})

Deno.test('a size below one is refused', () => {
  let threw = false
  try { chunkActions([plain('a')], 0) } catch { threw = true }
  assertEquals(threw, true)
})

Deno.test('a new question with 25 actions is one proposal the contract accepts (it used to fail after the model was paid for)', () => {
  const uuid = '11111111-1111-4111-8111-111111111111'
  const actions = [
    ProposedActionSchema.parse({ type: 'create_section', idempotency_key: 's1', trip_id: uuid, title: 'What ski rental do you need?', section_type: 'activities', decision_shape: 'personal' }),
    ...Array.from({ length: 24 }, (_, i) => ProposedActionSchema.parse({ type: 'create_option', idempotency_key: `o${i}`, section_id: 'ref:s1', title: `Item ${i}` })),
  ]
  const chunks = chunkActions(actions, 20)
  assertEquals(chunks.map((c) => c.length), [25])
  for (const chunk of chunks) ProposalSchema.parse({ trip_id: uuid, actions: chunk })
})
