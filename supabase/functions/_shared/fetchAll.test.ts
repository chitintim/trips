import { assertEquals, assertRejects } from 'jsr:@std/assert@1'
import { chunk, fetchAll, fetchAllIn } from './fetchAll.ts'

const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ i }))
const pager = (all: unknown[], calls: number[][] = []) => (from: number, to: number) => {
  calls.push([from, to])
  return Promise.resolve({ data: all.slice(from, to + 1), error: null })
}

Deno.test('fetchAll reads every page: 2,350 rows with a page size of 1,000', async () => {
  const calls: number[][] = []
  const got = await fetchAll(pager(rows(2350), calls))
  assertEquals(got.length, 2350)
  assertEquals(calls, [[0, 999], [1000, 1999], [2000, 2999]])
})

Deno.test('fetchAll: an exact multiple of the page size asks once more and stops on the empty page', async () => {
  const calls: number[][] = []
  assertEquals((await fetchAll(pager(rows(2000), calls))).length, 2000)
  assertEquals(calls.length, 3)
})

Deno.test('fetchAll: no rows, one request', async () => {
  const calls: number[][] = []
  assertEquals(await fetchAll(pager([], calls)), [])
  assertEquals(calls.length, 1)
})

Deno.test('fetchAll throws on a failed page instead of returning half the list', async () => {
  await assertRejects(
    () => fetchAll((from) => Promise.resolve(from === 0 ? { data: rows(1000), error: null } : { data: null, error: { message: 'boom', code: '57014' } })),
    Error,
    'fetchAll',
  )
})

Deno.test('chunk and fetchAllIn: ids are de-duplicated and chunked, each chunk is paged', async () => {
  assertEquals(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]])
  const seen: string[][] = []
  const got = await fetchAllIn<{ id: string }>(['a', 'b', 'a', 'c'], (part, from, to) => {
    seen.push(part)
    return Promise.resolve({ data: part.slice(from, to + 1).map((id) => ({ id })), error: null })
  }, { chunkSize: 2, pageSize: 1 })
  assertEquals(seen.map((p) => p.length > 0), seen.map(() => true))
  assertEquals(got.map((r) => r.id).sort(), ['a', 'b', 'c'])
})
