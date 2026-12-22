import { callRpc } from '../../../lib/callRpc'
import { redeemInvitation } from '../../../lib/queries/atomicSaves'
import { joinRefusalMessage } from '../../people/lib/inviteLink'

/**
 * The ONE way the app accepts an invitation code for the signed-in person (join page, sign-up, email-link callback). Two kinds of code exist and exactly one
 * server call uses either of them up:
 *   - an organiser's multi-use trip link:  join_trip_via_link   (20261222140000)
 *   - a single-use admin code:             redeem_invitation    (20261222090000), after join_trip_via_link has answered "that is not a link" without writing anything.
 * Each call is all-or-nothing and safe to repeat by the same person, so a failure never burns a code.
 */
export interface AcceptedInvitation {
  /** Null for a code that only makes an account and is not tied to a trip. */
  tripId: string | null
}

/** Database refusals that have already been written for a person to read. */
const PLAIN_HINTS = ['invite_used', 'invite_expired', 'invite_not_found', 'removed', 'reload']
const LINK_HINTS = ['revoked', 'expired', 'used_up', 'removed', 'not_found']

export class InvitationRefused extends Error {
  readonly hint: string | undefined
  constructor(message: string, hint: string | undefined) {
    super(message)
    this.hint = hint
  }
}

export async function acceptInvitation(code: string): Promise<AcceptedInvitation> {
  const upper = code.trim().toUpperCase()
  const link = await callRpc<{ trip_id: string }>('join_trip_via_link', { p_code: upper })
  if (!link.error) {
    if (link.data?.trip_id) return { tripId: link.data.trip_id }
    throw new Error('join_trip_via_link returned no trip')
  }
  const { hint, code: errorCode } = link.error
  // PGRST202: the function is not in the database yet (this front end shipped before the migration).
  if (hint !== 'not_a_link' && errorCode !== 'PGRST202') {
    if (hint && LINK_HINTS.includes(hint)) throw new InvitationRefused(joinRefusalMessage(hint), hint)
    throw Object.assign(new Error(link.error.message), { hint, code: errorCode })
  }
  try {
    const redeemed = await redeemInvitation(upper)
    return { tripId: redeemed.trip_id }
  } catch (err) {
    const h = (err as { hint?: string }).hint
    if (h && PLAIN_HINTS.includes(h)) throw new InvitationRefused((err as Error).message, h)
    throw err
  }
}
