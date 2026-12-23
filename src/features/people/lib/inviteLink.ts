import { appPath } from '../../../lib/appPath'

/**
 * Organiser invite links (W4-A). A link is the address `<site><base>join/<CODE>`: the join page (src/features/auth/JoinTrip.tsx, route `/join/:code`).
 * Always build it here, never by hand: `appPath` follows the site's base path.
 *
 *   signed-out new person  -> the join page shows the trip, then sends them to `/signup?code=<CODE>`
 *   signed-in person       -> the join page offers "Join this trip" (`?auto=1` joins at once only after a sign-up with this code on this device) through the database function join_trip_via_link
 */
export const INVITE_LINK_DAYS = 14
export const INVITE_LINK_MAX_PEOPLE = 30

/** The path the app uses for a join link, e.g. `/join/ABC123` (the code is upper-cased). */
export function joinPath(code: string, options: { auto?: boolean } = {}): string {
  return appPath(`join/${encodeURIComponent(code.trim().toUpperCase())}`) + (options.auto ? '?auto=1' : '')
}

/** The full address people open, e.g. `https://trips.example/join/ABC123`. */
export function inviteUrl(code: string, origin: string = typeof window !== 'undefined' ? window.location.origin : ''): string {
  return origin + joinPath(code)
}

/** The message that goes with the link when it is shared (WhatsApp, Messages, email). Plain words, no markup. */
export function inviteShareText(args: { tripName: string; inviterName?: string | null; url: string; asking?: boolean }): string {
  const who = args.inviterName?.trim()
  const lead = who ? `${who} has invited you to ${args.tripName} on Trips.` : `You're invited to ${args.tripName} on Trips.`
  return `${lead} Tap to join${args.asking === false ? '' : " and say if you're coming"}: ${args.url}`
}

export type InviteLinkState = 'live' | 'revoked' | 'expired' | 'used_up' | 'used'

/** One line about a link for the organiser: who can still use it and until when. `expires` is already formatted by the caller. */
export function describeInviteLink(link: { state: InviteLinkState; current_uses: number; max_uses: number | null }, expires: string): string {
  const joined = `${link.current_uses} ${link.current_uses === 1 ? 'person has' : 'people have'} joined`
  switch (link.state) {
    case 'live':
      return link.max_uses ? `${joined} (up to ${link.max_uses}). Works until ${expires}.` : `${joined}. Works until ${expires}.`
    case 'revoked':
      return `Switched off. ${joined}.`
    case 'used_up':
      return `Full: ${joined}.`
    case 'used':
      return `Used. ${joined}.`
    default:
      return `Ran out on ${expires}. ${joined}.`
  }
}

/** Plain-words message for what join_trip_via_link refused (by its hint). */
export function joinRefusalMessage(hint: string | null | undefined, fallback = "We couldn't add you to this trip. Please try again."): string {
  switch (hint) {
    case 'revoked':
      return 'This invite link has been switched off. Ask an organiser for a new one.'
    case 'expired':
      return 'This invite link has run out. Ask an organiser for a new one.'
    case 'used_up':
      return 'This invite link has been used by as many people as it allows. Ask an organiser for a new one.'
    case 'removed':
      return 'An organiser took you off this trip. Ask them to add you back.'
    case 'not_found':
    case 'not_a_link':
      return 'This invite link is not valid. Ask an organiser for a new one.'
    default:
      return fallback
  }
}

/** The database's wording when a code is a personal (single-use) invitation and not a trip link. JoinTrip uses it to fall back to the personal-invitation steps. */
export const NOT_A_LINK_MESSAGE = 'This is a personal invitation code, not a trip link'
