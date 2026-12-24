/** What a failed save says (M152). A sentence we wrote is shown as it is; a machine's words never are. */
import { friendlyError, looksTechnical } from '../../../lib/errors/friendlyError'
import { describeWriteError } from '../../../lib/writeRefusals'

export const OUR_SIDE = 'Something went wrong on our side. What you typed is still here, so try again in a minute.' // copy-ok: the final words of M152

export function saveFailureWords(err: unknown): string {
  const failure = friendlyError(err)
  if (failure.kind === 'server') return OUR_SIDE
  const own = describeWriteError(err)
  if (own && !looksTechnical(own)) return own
  // Not words of ours: what the shared helper knows about it (no signal, signed out, not allowed), else it is our side.
  return failure.kind === 'unknown' ? OUR_SIDE : failure.message
}
