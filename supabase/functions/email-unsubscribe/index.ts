import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2'
import { serviceClient } from '../_shared/supabaseClients.ts'
import { appBaseUrl } from '../_shared/appUrl.ts'
import { unsubscribeSecret } from '../_shared/unsubscribeToken.ts'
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
    async setTripMuted(tripId, userId, muted) {
      const { data, error } = await db.from('trip_participants').update({ reminders_muted: muted }).eq('trip_id', tripId).eq('user_id', userId).select('user_id')
      if (error) {
        // 42703 = the column is not there yet (migration not applied).
        if (error.code === '42703' || /reminders_muted/.test(error.message ?? '')) return 'unavailable'
        throw new Error('update failed')
      }
      return (data ?? []).length > 0 ? 'ok' : 'not_member'
    },
  }
}

Deno.serve((req) => handleUnsubscribe(req, { secret: unsubscribeSecret(), store: storeFor(serviceClient()), appBaseUrl: appBaseUrl() }))
