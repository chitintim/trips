/**
 * Your own `users` row, for every screen that needs more of it than a name and a picture. It comes from `get_my_profile()`: after the last step of the fourth batch the
 * table itself gives nobody their email, site role, settings or time zone, their own row included.
 *
 * On a database without the function there is NO fallback to those columns: the row has the names and picture only (`full: false`), plus your address from your own
 * sign-in, and whatever needs the rest says it is not available. Any other failure is a failure: a profile that could not be read is never treated as an empty one.
 */
import { supabase } from '../supabase'
import { callRpc } from '../callRpc'
import type { User } from '../../types'

/** Everything the lockdown still lets anybody read of a `users` row (without `last_name` and `deleted_at` the profile form could not be filled in). */
export const OWN_ROW_FALLBACK = 'id, full_name, first_name, last_name, avatar_url, avatar_data, deleted_at'

export interface MyProfile {
  /** When `full` is false only the columns of OWN_ROW_FALLBACK (and the signed-in address) are there, whatever the type says. */
  row: User | null
  full: boolean
}

const isMissing = (error: { code?: string }) => error.code === 'PGRST202' || error.code === '42883'

export async function fetchMyProfile(userId: string): Promise<MyProfile> {
  const { data, error } = await callRpc<User[] | User>('get_my_profile', {})
  if (!error) {
    const rows = Array.isArray(data) ? data : data ? [data] : []
    return { row: rows.find((r) => r.id === userId) ?? null, full: true }
  }
  if (!isMissing(error)) throw Object.assign(new Error(error.message), error)
  const own = await supabase.from('users').select(OWN_ROW_FALLBACK).eq('id', userId).single()
  if (own.error) throw own.error
  const session = (await supabase.auth.getSession()).data.session
  const email = session?.user.id === userId ? session.user.email : undefined
  return { row: { ...(own.data as unknown as User), ...(email ? { email } : {}) }, full: false }
}
