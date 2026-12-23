import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2'
import { serviceClient } from '../_shared/supabaseClients.ts'
import { appBaseUrl } from '../_shared/appUrl.ts'
import { unsubscribeSecret } from '../_shared/unsubscribeToken.ts'
import { isMissingColumnError, readWithChoices, type EmailChoiceRow, hasTwoSwitches, wantsPersonal } from '../_shared/paymentNoticeSwitches.ts'
import { handleUnsubscribe, type UnsubscribeStore } from './handler.ts'

function storeFor(db: SupabaseClient): UnsubscribeStore {
  return {
    async tripName(tripId) {
      const { data } = await db.from('trips').select('name').eq('id', tripId).maybeSingle()
      return (data as { name?: string } | null)?.name ?? null
    },
    async setAllEmails(userId, enabled) {
      const { data, error } = await db.from('users').update({ email_notifications_enabled: enabled }).eq('id', userId).select('id')
      if (error) throw new Error('update failed')
      return (data ?? []).length > 0
    },
    async setReminderEmails(userId, enabled) {
      const { error } = await db.rpc('set_email_choices', { p_reminders: enabled, p_user_id: userId })
      if (!error) return true
      if (error.hint === 'not_found') return false
      // before the second switch there is only the one column
      if (error.code === 'PGRST202' || error.code === '42883') return await this.setAllEmails(userId, enabled)
      throw new Error('update failed')
    },
    async setTripMuted(tripId, userId, muted) {
      const { data, error } = await db.from('trip_participants').update({ reminders_muted: muted }).eq('trip_id', tripId).eq('user_id', userId).select('user_id')
      if (error) {
        // 42703 = the column is not there yet (migration not applied).
        if (error.code === '42703' || /reminders_muted/.test(error.message ?? '')) return 'unavailable'
        throw new Error('update failed')
      }
      return (data ?? []).length > 0 ? 'ok' : 'not_member'
    },
    async setPersonalEmails(userId, enabled) {
      const { data, error } = await db.from('users').update({ personal_emails_enabled: enabled }).eq('id', userId).select('id')
      if (error) {
        if (isMissingColumnError(error)) return 'unavailable'
        throw new Error('update failed')
      }
      return (data ?? []).length > 0 ? 'ok' : 'not_found'
    },
    async choices(userId) {
      const { data } = await readWithChoices<EmailChoiceRow>('email_notifications_enabled', (cols) => db.from('users').select(cols).eq('id', userId).maybeSingle())
      if (!data) return null
      return { reminders: data.email_notifications_enabled !== false, personal: hasTwoSwitches(data) ? wantsPersonal(data) : null }
    },
  }
}

Deno.serve((req) => handleUnsubscribe(req, { secret: unsubscribeSecret(), store: storeFor(serviceClient()), appBaseUrl: appBaseUrl() }))
