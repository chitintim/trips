/** The writes of the profile sheet and the profile settings, shared with the contract tests. */
import { supabase } from '../../../lib/supabase'
import type { UserUpdate } from '../../../types'
import { buildZoneUpdate } from './zoneUpdate'

export function saveProfile(userId: string, update: UserUpdate) {
  return supabase.from('users').update(update).eq('id', userId)
}

/** The one switch for all reminder e-mails. Only while there is one: with two, `set_email_choices` changes one without the other (useEmailChoices). */
export function saveEmailSwitch(userId: string, on: boolean) {
  return supabase.from('users').update({ email_notifications_enabled: on }).eq('id', userId)
}

export function saveTimeZone(userId: string, value: string, device: string) {
  return supabase.from('users').update(buildZoneUpdate(value, device) as UserUpdate).eq('id', userId)
}
