// Tells the database which time zone this device is in, so emails can show times on the recipient's own clock (docs/TIME.md, rule 8).
// Call it once per app start for a signed-in person; it writes nothing when the stored zone already matches, and a failure is harmless (the trip zone is used instead).
import { callRpc } from '../callRpc'
import { deviceZone } from './zones'

/** Reports the device zone through set_my_time_zone unless `stored` (users.time_zone as already loaded) already equals it. Never throws. Returns true when it wrote. */
export async function reportMyTimeZone(stored: string | null | undefined, zone: string = deviceZone()): Promise<boolean> {
  if (stored === zone) return false
  const { error } = await callRpc<string>('set_my_time_zone', { p_tz: zone })
  return !error
}
