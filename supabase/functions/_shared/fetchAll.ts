/**
 * Read every row of a query, however many there are.
 *
 * PostgREST answers at most `max_rows` (1000 on this project) rows per request and says nothing when it cuts the list short. A job that counts
 * rows ("how many reminders has this person already had?") or loops over every row of a table then works on a TRUNCATED list once the table grows
 * past that: the counts come out too low and the caps stop working. Every server-side list that can grow goes through this helper.
 *
 * `makeQuery(from, to)` must return the query for ONE page with `.range(from, to)` already applied (and a stable `.order(...)` so pages do not
 * overlap). The helper stops at the first short page. A failed page throws, so a caller never works on a half-read list.
 */

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type PageResult = PromiseLike<{ data: any[] | null; error: { message?: string; code?: string } | null }>

export const PAGE_SIZE = 1000

export async function fetchAll<T>(makeQuery: (from: number, to: number) => PageResult, pageSize: number = PAGE_SIZE): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await makeQuery(from, from + pageSize - 1)
    if (error) throw new Error(`fetchAll: ${error.code ?? 'error'} ${error.message ?? ''}`.trim())
    const rows = (data ?? []) as T[]
    out.push(...rows)
    if (rows.length < pageSize) return out
  }
}

/** Split a list into chunks (an `.in('id', ids)` filter with thousands of ids overflows the request URL). */
export function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

/** `.in(column, ids)` over any number of ids and any number of rows: one paged read per chunk of ids, results joined. */
export async function fetchAllIn<T>(
  ids: readonly string[],
  makeQuery: (idChunk: string[], from: number, to: number) => PageResult,
  opts: { chunkSize?: number; pageSize?: number } = {},
): Promise<T[]> {
  const out: T[] = []
  for (const part of chunk([...new Set(ids)], opts.chunkSize ?? 150)) {
    out.push(...(await fetchAll<T>((from, to) => makeQuery(part, from, to), opts.pageSize)))
  }
  return out
}
