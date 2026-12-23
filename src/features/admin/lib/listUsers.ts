/** Everybody, for the site admin's screens: `list_users_for_admin`. After the column lockdown the table gives nobody else's address or role. */
import { callRpc } from '../../../lib/callRpc'
import type { User } from '../../../types'

export type AdminUser = User & { is_test?: boolean; deleted_at?: string | null }

export const ADMIN_USERS_KEY = ['adminUsers'] as const

/** `null`: the database does not have the function yet. The list is then not available; nothing else is read instead. */
export async function listUsersForAdmin(): Promise<AdminUser[] | null> {
  const { data, error } = await callRpc<AdminUser[]>('list_users_for_admin', {})
  if (!error) return data ?? []
  if (error.code === 'PGRST202' || error.code === '42883') return null
  throw new Error(error.message)
}
