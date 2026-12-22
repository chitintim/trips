import { useQueryClient } from '@tanstack/react-query'
import { supabase } from '../../../lib/supabase'
import { queryKeys } from '../../../lib/queries/queryKeys'

/**
 * "No reminder emails from this trip" for the signed-in person. One setting (trip_participants.reminders_muted, which the reminder engine and the link in the
 * email also use) and one writer for both places that show it: the People tab and Profile. Both lists are read again afterwards, so they cannot disagree.
 */
export function useSetRemindersMuted() {
  const queryClient = useQueryClient()
  return async (tripId: string, userId: string, muted: boolean): Promise<{ error: unknown }> => {
    const { data, error } = await supabase
      .from('trip_participants')
      .update({ reminders_muted: muted } as never)
      .eq('trip_id', tripId)
      .eq('user_id', userId)
      .select('user_id')
    await Promise.all([queryClient.invalidateQueries({ queryKey: queryKeys.participants(tripId) }), queryClient.invalidateQueries({ queryKey: ['profile-mutes', userId] })])
    return { error: error ?? (data?.length ? null : new Error('nothing was saved')) }
  }
}
