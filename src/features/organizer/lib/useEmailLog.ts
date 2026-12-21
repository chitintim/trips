import { useQuery } from '@tanstack/react-query'
import { supabase } from '../../../lib/supabase'
import { throwIfError } from '../../../lib/queries/assertRowsAffected'
import type { EmailLogRow } from './emailLog'

export const EMAIL_LOG_PAGE = 200

/** The newest `limit` notification rows of a trip, with the status columns (organisers and the person themselves can read them; RLS decides). */
export function useEmailLog(tripId: string | undefined, limit: number = EMAIL_LOG_PAGE) {
  return useQuery({
    queryKey: ['emailLog', tripId ?? '', limit],
    queryFn: async (): Promise<EmailLogRow[]> => {
      const { data, error } = await supabase
        .from('notifications')
        .select('*')
        .eq('trip_id', tripId as string)
        .order('sent_at', { ascending: false })
        .limit(limit)
      throwIfError(error)
      return (data ?? []) as unknown as EmailLogRow[]
    },
    enabled: !!tripId,
  })
}
