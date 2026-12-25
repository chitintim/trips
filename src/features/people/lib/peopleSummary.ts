import type { RsvpStanding } from './rsvpStanding'

/**
 * "1 not sure" for the Who's coming summary; "1 not sure (trip full)" when
 * every one of them is down as not sure only because the trip is full.
 */
export function notSureSummary(count: number, standings: ReadonlyMap<string, RsvpStanding>): string {
  const base = `${count} not sure`
  const fullCount = [...standings.values()].filter((s) => (s.status === 'interested' || s.status === 'conditional') && s.kind === 'no_place' && !s.placeHeld).length
  return count > 0 && fullCount === count ? `${base} (trip full)` : base
}

export interface NotAskedPerson {
  name: string
  standing: RsvpStanding
}

/**
 * One quiet line for the Waiting-on board naming people who are NOT being
 * asked "Are you coming?" and why, e.g. "Not asking: Tim — not sure, but the
 * trip is full." Null when everyone is being asked as normal.
 */
export function notAskingLine(people: ReadonlyArray<NotAskedPerson>): string | null {
  // one sentence for each reason, naming everybody it applies to
  const byWhy = new Map<string, string[]>()
  for (const { name, standing } of people) {
    if (standing.kind !== 'no_place' && standing.kind !== 'closed') continue
    const answer = standing.status === 'interested' || standing.status === 'conditional' ? 'not sure' : 'no reply'
    const why = standing.kind === 'closed' ? 'the trip is booked' : standing.placeHeld ? 'a free place goes to the waitlist first' : 'the trip is full'
    byWhy.set(why, [...(byWhy.get(why) ?? []), `${name} (${answer})`])
  }
  const said = [...byWhy].map(([why, names]) => `No reminders for ${names.length < 2 ? names[0] : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`}, because ${why}.`)
  return said.length ? said.join(' ') : null
}

/** True when the notice stands in for the usual "Update my answer" button (a plain waitlister keeps it). */
export function standingReplacesAnswerButton(standing: RsvpStanding): boolean {
  return (standing.kind === 'no_place' || standing.kind === 'closed') && !standing.underway
}

/**
 * How many people are "invited" for the "12 invited for 8 places" note: the people still in the picture. Someone who said no, or cancelled, is out and does not count
 * (PPL-12); removed people never do.
 */
export function stillInvitedCount(participants: ReadonlyArray<{ active?: boolean | null; confirmation_status?: string | null }>): number {
  return participants.filter((p) => p.active !== false && p.confirmation_status !== 'declined' && p.confirmation_status !== 'cancelled').length
}

/** "Ask Sam or Priya" / "Ask Sam, Priya or Alex": who to ask, by name (UX-18). Falls back to "Ask an organiser" when none are known. */
export function askOrganisersLine(organiserNames: ReadonlyArray<string>): string {
  const names = organiserNames.map((n) => n.trim()).filter(Boolean)
  if (names.length === 0) return 'Ask an organiser'
  if (names.length === 1) return `Ask ${names[0]}`
  return `Ask ${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`
}
