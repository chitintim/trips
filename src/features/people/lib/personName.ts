/**
 * One way to show a person's name (W4-A, PPL-16). Names are trimmed; a name that is only spaces counts as no name; the fallbacks are first name, then email, then a neutral word.
 * `disambiguate` adds the last-name initial (or the email) when two people in the same list share a first name.
 */
export interface NameFields {
  full_name?: string | null
  first_name?: string | null
  last_name?: string | null
  email?: string | null
}

const clean = (v: string | null | undefined): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '')

/** Trim a name for saving: collapses runs of spaces, returns '' for whitespace-only input (callers refuse to save an empty name). */
export function cleanNameInput(v: string | null | undefined): string {
  return clean(v)
}

/** The first word of the best name we have ("Mary Ann Smith" with first_name "Mary Ann" gives "Mary Ann"). */
export function firstNameOf(user: NameFields | null | undefined): string {
  if (!user) return ''
  const first = clean(user.first_name)
  if (first) return first
  const full = clean(user.full_name)
  if (full) return full.split(' ')[0]
  return clean(user.email).split('@')[0]
}

export function personName(user: NameFields | null | undefined, options: { fallback?: string } = {}): string {
  const fallback = options.fallback ?? 'Someone'
  if (!user) return fallback
  const full = clean(user.full_name)
  if (full) return full
  const joined = [clean(user.first_name), clean(user.last_name)].filter(Boolean).join(' ')
  if (joined) return joined
  const email = clean(user.email)
  return email || fallback
}

/** Names for a whole list, with people who share a first name told apart ("Alex T", "Alex W"). Keyed by the id the caller supplies. */
export function personNames<T extends NameFields & { id: string }>(users: ReadonlyArray<T>): Map<string, string> {
  const counts = new Map<string, number>()
  for (const u of users) {
    const f = firstNameOf(u).toLowerCase()
    counts.set(f, (counts.get(f) ?? 0) + 1)
  }
  const out = new Map<string, string>()
  for (const u of users) {
    const first = firstNameOf(u)
    const shared = (counts.get(first.toLowerCase()) ?? 0) > 1
    const last = clean(u.last_name) || clean(u.full_name).split(' ').slice(1).join(' ')
    out.set(u.id, shared && last ? `${first} ${last.charAt(0).toUpperCase()}` : shared && !last ? personName(u) : first || personName(u))
  }
  return out
}
