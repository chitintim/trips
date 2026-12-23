import { assertEquals } from 'jsr:@std/assert@1'
import { runStorageCleanup } from './runStorageCleanup.ts'

function fake(queue: Array<{ id: string; bucket: string; path: string; attempts: number }>, used: string[], failing: string[] = [], booked: string[] = [], bookingsBroken = false) {
  const removed: string[] = []
  const updates: Array<{ id: string; values: Record<string, unknown> }> = []
  const db = {
    from(table: string) {
      let path = ''
      let values: Record<string, unknown> | null = null
      const q = {
        select: () => q,
        is: () => q,
        lt: () => q,
        order: () => q,
        eq: (col: string, v: string) => {
          if (col === 'receipt_url' || col === 'document_url') path = v
          if (col === 'id' && values) updates.push({ id: v, values })
          return q
        },
        update: (v: Record<string, unknown>) => {
          values = v
          return q
        },
        limit: () => {
          if (table === 'expenses') return Promise.resolve({ data: used.includes(path) ? [{ id: 'e' }] : [], error: null })
          if (table === 'bookings') return Promise.resolve(bookingsBroken ? { data: null, error: { message: 'down' } } : { data: booked.includes(path) ? [{ id: 'b' }] : [], error: null })
          return Promise.resolve({ data: queue, error: null })
        },
      }
      return q
    },
    storage: {
      from: () => ({
        remove: (paths: string[]) => {
          if (failing.includes(paths[0])) return Promise.resolve({ error: { message: 'no' } })
          removed.push(...paths)
          return Promise.resolve({ error: null })
        },
      }),
    },
  }
  return { db, removed, updates }
}

Deno.test('removes unused files, keeps a file an expense uses again, counts a failure', async () => {
  const f = fake(
    [
      { id: '1', bucket: 'receipts', path: 'a.jpg', attempts: 0 },
      { id: '2', bucket: 'receipts', path: 'b.jpg', attempts: 0 },
      { id: '3', bucket: 'receipts', path: 'c.jpg', attempts: 2 },
    ],
    ['b.jpg'],
    ['c.jpg'],
  )
  assertEquals(await runStorageCleanup(f.db, new Date('2027-01-01T00:00:00Z')), { removed: 1, kept: 1, errors: 1 })
  assertEquals(f.removed, ['a.jpg'])
  assertEquals(f.updates.map((u) => [u.id, Object.keys(u.values)[0]]), [['1', 'done_at'], ['2', 'done_at'], ['3', 'attempts']])
})

const BOOKED = 'u1/bookings/kept.pdf'
const ORPHAN = 'u1/bookings/orphan.pdf'
const two = [
  { id: '1', bucket: 'receipts', path: BOOKED, attempts: 0 },
  { id: '2', bucket: 'receipts', path: ORPHAN, attempts: 0 },
]

Deno.test('a file a booking points at is kept; a true orphan is still removed', async () => {
  const f = fake(two, [], [], [BOOKED])
  assertEquals(await runStorageCleanup(f.db, new Date('2027-01-01T00:00:00Z')), { removed: 1, kept: 1, errors: 0 })
  assertEquals(f.removed, [ORPHAN])
  assertEquals(f.updates.map((u) => u.id), ['1', '2'])
})

Deno.test('when the bookings cannot be read, nothing is removed and the rows wait for the next run', async () => {
  const f = fake(two, [], [], [BOOKED], true)
  assertEquals(await runStorageCleanup(f.db, new Date('2027-01-01T00:00:00Z')), { removed: 0, kept: 0, errors: 2 })
  assertEquals(f.removed, [])
  assertEquals(f.updates, [])
})
