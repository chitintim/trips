import { useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../supabase'
import { callRpc } from '../callRpc'

/** The person's two email switches. */
export interface UseEmailChoicesResult {
  /** True once "about my money and my place" is its own switch. */
  split: boolean
  /** Payments said to be made to you, receipts to fill in, a place offered to you. */
  personal: boolean
  setPersonal: (on: boolean) => Promise<void>
}

export const emailChoicesKey = (userId: string | undefined) => ['email-choices', userId] as const

/** `split` stays false while the column cannot be read (a database that does not have it yet, or no connection): the one old switch is drawn. */
export function useEmailChoices(userId: string | undefined): UseEmailChoicesResult {
  const client = useQueryClient()
  const { data } = useQuery({
    queryKey: emailChoicesKey(userId),
    enabled: !!userId,
    retry: false,
    queryFn: async (): Promise<boolean | null> => {
      const { data: row, error } = await supabase.from('users').select('personal_emails_enabled' as never).eq('id', userId!).maybeSingle()
      if (error) return null
      const value = (row as { personal_emails_enabled?: unknown } | null)?.personal_emails_enabled
      return typeof value === 'boolean' ? value : null
    },
  })
  const split = typeof data === 'boolean'

  const setPersonal = async (on: boolean) => {
    if (!userId || !split) throw new Error("This isn't switched on yet.")
    // the two switches are set apart only through this function: a direct write of the old one sets both (20261224100000)
    const { error } = await callRpc('set_email_choices', { p_personal: on })
    if (error) throw new Error("Couldn't save that. Try again.")
    client.setQueryData(emailChoicesKey(userId), on)
  }

  return { split, personal: data ?? true, setPersonal }
}
