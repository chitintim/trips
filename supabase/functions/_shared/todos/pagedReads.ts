/**
 * Reads that return EVERY row (W3-D, BUG-MONEY-05), for the server-side to-dos snapshot.
 *
 * A plain PostgREST select silently stops at 1,000 rows, and a `.in('expense_id', ids)` with hundreds of ids makes a URL the gateway may refuse. Either one would
 * hand the to-dos engine, the digest and the assistant a snapshot that is quietly missing expenses, receipt lines or claims, with no error. These helpers read page
 * by page and in groups of ids, and fail loudly instead of returning a partial list.
 *
 * Same idea as `fetchAll` in src/lib/queries/fetchAll.ts (the browser side). Not mirrored byte for byte: the two sides have different clients and error types.
 */

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyQuery = any
type PageRes = { data: unknown; error: { code?: string | null; message?: string | null } | null }

export const PAGE_SIZE = 1000
export const MAX_PAGES = 20
/** Ids per `.in(...)` request: 100 uuids is about 3.7 kB of URL. */
export const IN_CHUNK = 100

/**
 * `.range(from, to)` when the client has it (the real one always does). A client without it (the unit-test fake) answers the whole query in one go, which is
 * less than one page there, so the read ends after the first page.
 */
export function withRange(q: AnyQuery, from: number, to: number): AnyQuery {
  return typeof q?.range === 'function' ? q.range(from, to) : q
}

/**
 * Every row of one ordered query, page by page. `make(from, to)` must build the SAME query for that inclusive range, ordered by something unique (add the
 * primary key last) so pages never overlap. An error on any page is returned as it is; a last page that is still full after MAX_PAGES is an error, never a
 * partial list.
 */
export async function readAll(make: (from: number, to: number) => PromiseLike<PageRes>, pageSize = PAGE_SIZE): Promise<PageRes> {
  const rows: unknown[] = []
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await make(page * pageSize, page * pageSize + pageSize - 1)
    if (res.error) return res
    const got = (res.data ?? []) as unknown[]
    rows.push(...got)
    if (got.length < pageSize) return { data: rows, error: null }
  }
  return { data: null, error: { code: 'too_many_rows', message: 'more rows than can be read at once' } }
}

/** `readAll` for a list of ids: the ids go in groups of IN_CHUNK, each group read in full, the rows joined in order. */
export async function readAllIn(ids: readonly string[], make: (chunk: string[], from: number, to: number) => PromiseLike<PageRes>): Promise<PageRes> {
  const rows: unknown[] = []
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const chunk = ids.slice(i, i + IN_CHUNK)
    const res = await readAll((from, to) => make(chunk, from, to))
    if (res.error) return res
    rows.push(...((res.data ?? []) as unknown[]))
  }
  return { data: rows, error: null }
}
