import { useQuery, useQueryClient } from '@tanstack/react-query'
import { callRpc } from '../callRpc'
import { fetchMyProfile } from './myProfile'

/** The person's two email switches. */
export interface UseEmailChoicesResult {
  /** True once "about my money and my place" is its own switch. */
  split: boolean
  /** Payments said to be made to you, receipts to fill in, a place offered to you. */
  personal: boolean
  setPersonal: (on: boolean) => Promise<void>
  /** The reminder switch alone, once there are two: a direct write of the old column would set both. */
  setReminders: (on: boolean) => Promise<void>
}

export const emailChoicesKey = (userId: string | undefined) => ['currentUser', userId, 'email-choices'] as const

/** `split` stays false while your own row cannot be read (a database without `get_my_profile`, or no connection): the one old switch is drawn. */
export function useEmailChoices(userId: string | undefined): UseEmailChoicesResult {
  const client = useQueryClient()
  const { data } = useQuery({
    queryKey: emailChoicesKey(userId),
    enabled: !!userId,
    retry: false,
    queryFn: async (): Promise<boolean | null> => {
      const { row } = await fetchMyProfile(userId!)
      const value = (row as { personal_emails_enabled?: unknown } | null)?.personal_emails_enabled
      return typeof value === 'boolean' ? value : null
    },
  })
  const split = typeof data === 'boolean'

  // the two switches are set apart only through this function: a direct write of the old one sets both (20261224100000)
  const save = async (change: { p_personal: boolean } | { p_reminders: boolean }) => {
    if (!userId || !split) throw new Error("This isn't switched on yet.")
    const { error } = await callRpc('set_email_choices', change)
    if (error) throw new Error("Couldn't save that. Try again.")
  }
  const setPersonal = async (on: boolean) => {
    await save({ p_personal: on })
    client.setQueryData(emailChoicesKey(userId), on)
  }
  const setReminders = (on: boolean) => save({ p_reminders: on })

  return { split, personal: data ?? true, setPersonal, setReminders }
}
