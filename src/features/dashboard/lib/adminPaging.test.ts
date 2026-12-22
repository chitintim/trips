import { describe, expect, it } from 'vitest'
import { searchAndPage } from './adminPaging'

const people = Array.from({ length: 45 }, (_, i) => ({ name: `Person ${i + 1}`, email: `p${i + 1}@example.com` }))
const textOf = (p: { name: string; email: string }) => [p.name, p.email]

describe('searchAndPage', () => {
  it('pages the whole list when nothing is typed', () => {
    const r = searchAndPage(people, '', textOf, 3, 20)
    expect(r).toMatchObject({ total: 45, page: 3, pages: 3 })
    expect(r.rows.map((p) => p.name)).toEqual(['Person 41', 'Person 42', 'Person 43', 'Person 44', 'Person 45'])
  })
  it('matches every word, in any field and any case', () => {
    expect(searchAndPage(people, 'PERSON p12@', textOf, 1).rows.map((p) => p.name)).toEqual(['Person 12'])
  })
  it('falls back to the last page when the list shrank', () => {
    expect(searchAndPage(people.slice(0, 3), '', textOf, 9, 2)).toMatchObject({ page: 2, pages: 2 })
  })
  it('has one empty page when nothing matches', () => {
    expect(searchAndPage(people, 'nobody', textOf, 1)).toMatchObject({ rows: [], total: 0, page: 1, pages: 1 })
  })
})
