/** Client-side search and paging for the admin lists (Users, Invitations). */
export const ADMIN_PAGE_SIZE = 20

export interface AdminPage<T> {
  rows: T[]
  /** How many rows match the search, across all pages. */
  total: number
  /** The page shown, from 1. A page past the end (a search or a delete shrank the list) shows the last one. */
  page: number
  pages: number
}

/** Every word typed must appear somewhere in the row's text, in any order, ignoring case. */
export function searchAndPage<T>(
  items: ReadonlyArray<T>,
  query: string,
  textOf: (item: T) => ReadonlyArray<string | null | undefined>,
  page: number,
  size: number = ADMIN_PAGE_SIZE
): AdminPage<T> {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const matching = words.length
    ? items.filter((item) => {
        const text = textOf(item).filter(Boolean).join(' ').toLowerCase()
        return words.every((w) => text.includes(w))
      })
    : items
  const pages = Math.max(1, Math.ceil(matching.length / size))
  const current = Math.min(Math.max(1, page), pages)
  return { rows: matching.slice((current - 1) * size, current * size), total: matching.length, page: current, pages }
}
