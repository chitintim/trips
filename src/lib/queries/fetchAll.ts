// Reads that must return EVERY row (W1-E wrote this inside useExpenses.ts; W3-D moved it here so the other read hooks can use it without an import cycle).

/** Rows the database returns per request (PostgREST's default cap); a bigger list is read page by page. */
export const READ_PAGE_SIZE = 1000
/** More pages than this means something is wrong (a runaway query), not a big trip. */
export const READ_MAX_PAGES = 20

export type PageResult<T> = { data: T[] | null; error: { message: string } | null }

/**
 * Reads EVERY row of a query, one `.range` page at a time. A plain select silently stops at 1,000 rows, which would drop expenses, lines or claims
 * from the balances without any error. `fetchPage(from, to)` must run the same ordered query for that inclusive range (order by a unique column so pages
 * never overlap). Throws when the last page is still full after READ_MAX_PAGES pages: a partial list is never returned as if it were whole.
 */
export async function fetchAll<T>(fetchPage: (from: number, to: number) => PromiseLike<PageResult<T>>, pageSize = READ_PAGE_SIZE): Promise<T[]> {
  const rows: T[] = []
  for (let page = 0; page < READ_MAX_PAGES; page++) {
    const { data, error } = await fetchPage(page * pageSize, page * pageSize + pageSize - 1)
    if (error) throw error
    const got = data ?? []
    rows.push(...got)
    if (got.length < pageSize) return rows
  }
  throw new Error('This trip has more records than can be loaded at once. Please contact support.')
}
