/**
 * What an organiser's screens say about somebody who was put on the trip and has not joined, and where an address is shown beside a name
 * (only when somebody has no name, or two people share one). Addresses come from `useTripEmails` and nowhere else.
 */
import { personName, type NameFields } from './personName'

export const NOT_JOINED_WORDS = "hasn't joined yet"

/** After adding somebody. */
export const SEND_THE_LINK = 'Send them the trip link: until they open it, they get no emails.'

export const notJoinedSentence = (name: string) => `${name} hasn't joined yet. No emails go out to somebody who hasn't opened the trip link.`

export const NO_ADDRESSES: ReadonlyMap<string, string> = new Map()

/** user id -> the address to draw beside their name. Nobody else is in the map. */
export function addressesBeside(
  people: ReadonlyArray<{ user_id: string; user?: NameFields | null }>,
  emailOf: (userId: string) => string | null
): Map<string, string> {
  const named = people.map((p) => ({ id: p.user_id, name: personName(p.user, { fallback: '' }).toLowerCase() }))
  const count = new Map<string, number>()
  for (const p of named) count.set(p.name, (count.get(p.name) ?? 0) + 1)
  return new Map(
    named.flatMap((p) => {
      const address = !p.name || (count.get(p.name) ?? 0) > 1 ? emailOf(p.id) : null
      return address ? [[p.id, address] as const] : []
    })
  )
}
