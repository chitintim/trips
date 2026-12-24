/** First names, a bit more only where two people on the trip share one (141, section 0): the same rule as the claim screens. */
import { displayNames } from '../claims/claimNames'

type Person = { user_id: string; user?: { full_name?: string | null } | null }

export function firstNames(...lists: ReadonlyArray<ReadonlyArray<Person>>): Record<string, string> {
  const all = new Map(lists.flat().map((p) => [p.user_id, p.user?.full_name || 'someone']))
  const short = displayNames([...all].map(([id, fullName]) => ({ id, fullName })))
  return Object.fromEntries([...all].map(([id, full]) => [id, short.get(id)?.label ?? full]))
}
