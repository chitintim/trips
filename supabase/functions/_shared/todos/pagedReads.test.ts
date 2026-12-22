import { assertEquals } from 'jsr:@std/assert@1'
import { IN_CHUNK, MAX_PAGES, readAll, readAllIn, withRange } from './pagedReads.ts'

const rowsOf = (n: number, start = 0) => Array.from({ length: n }, (_, i) => ({ id: start + i }))

Deno.test('readAll reads page after page until a short page', async () => {
  const all = rowsOf(2500)
  const calls: Array<[number, number]> = []
  const res = await readAll((from, to) => {
    calls.push([from, to])
    return Promise.resolve({ data: all.slice(from, to + 1), error: null })
  })
  assertEquals(res.error, null)
  assertEquals((res.data as unknown[]).length, 2500)
  assertEquals(calls, [[0, 999], [1000, 1999], [2000, 2999]])
})

Deno.test('readAll: an exactly full last page asks once more and stops on the empty one', async () => {
  const all = rowsOf(2000)
  const res = await readAll((from, to) => Promise.resolve({ data: all.slice(from, to + 1), error: null }))
  assertEquals((res.data as unknown[]).length, 2000)
})

Deno.test('readAll returns the first error as it is, never a partial list', async () => {
  const res = await readAll((from) => Promise.resolve(from === 0 ? { data: rowsOf(1000), error: null } : { data: null, error: { code: '42P01', message: 'gone' } }))
  assertEquals(res.error?.code, '42P01')
  assertEquals(res.data, null)
})

Deno.test('readAll refuses a list that never ends', async () => {
  const res = await readAll(() => Promise.resolve({ data: rowsOf(1000), error: null }))
  assertEquals(res.error?.code, 'too_many_rows')
})

Deno.test('readAllIn sends the ids in groups and joins every row', async () => {
  const ids = Array.from({ length: IN_CHUNK * 2 + 5 }, (_, i) => `id-${i}`)
  const sizes: number[] = []
  const res = await readAllIn(ids, (chunk, from, to) => {
    sizes.push(chunk.length)
    return Promise.resolve({ data: chunk.map((id) => ({ id })).slice(from, to + 1), error: null })
  })
  assertEquals(sizes, [IN_CHUNK, IN_CHUNK, 5])
  assertEquals((res.data as unknown[]).length, ids.length)
})

Deno.test('readAllIn with no ids reads nothing', async () => {
  let called = false
  const res = await readAllIn([], () => { called = true; return Promise.resolve({ data: [], error: null }) })
  assertEquals(called, false)
  assertEquals(res.data, [])
})

Deno.test('withRange uses .range when the client has it and leaves a client without it alone', () => {
  const seen: Array<[number, number]> = []
  const withIt = { range: (a: number, b: number) => { seen.push([a, b]); return 'ranged' } }
  assertEquals(withRange(withIt, 5, 9), 'ranged')
  assertEquals(seen, [[5, 9]])
  const without = {}
  assertEquals(withRange(without, 0, 9), without)
})

Deno.test('MAX_PAGES x PAGE_SIZE covers a very large trip', () => {
  assertEquals(MAX_PAGES * 1000 >= 20000, true)
})
