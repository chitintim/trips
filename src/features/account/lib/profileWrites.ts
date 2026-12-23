/** The writes of the profile sheet and the profile settings, shared with the contract tests. */
import { supabase } from '../../../lib/supabase'
import type { UserUpdate } from '../../../types'
import { buildZoneUpdate } from './zoneUpdate'

export function saveProfile(userId: string, update: UserUpdate) {
  return supabase.from('users').update(update).eq('id', userId)
}

export function saveTimeZone(userId: string, value: string, device: string) {
  return supabase.from('users').update(buildZoneUpdate(value, device) as UserUpdate).eq('id', userId)
}
