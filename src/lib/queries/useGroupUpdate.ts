import { useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { callRpc } from '../callRpc'
import { newClientId } from '../submitGuard'
import { supabase } from '../supabase'

/** "Put it in the next daily email" for organisers. Hand `emailGroup` to ShareMessageSheet as it is; null draws no choice. */
export type GroupUpdateKind = 'dates' | 'plan' | 'note' | 'other'

export function useGroupUpdate(tripId: string | undefined, kind: GroupUpdateKind): { emailGroup: { send: (message: string) => Promise<void> } | null } {
  const client = useQueryClient()
  const key = ['group-update', tripId] as const
  const { data: goesOut } = useQuery({
    queryKey: key,
    enabled: !!tripId,
    retry: false,
    queryFn: async (): Promise<boolean> => {
      // The table first: a database without it is asked nothing more, and nothing is reported as an error.
      const table = await supabase.from('trip_updates' as never).select('id').eq('trip_id', tripId!).limit(1)
      if (table.error) return false
      const { data, error } = await callRpc<boolean>('group_updates_go_out', { p_trip_id: tripId })
      return !error && data === true
    },
  })
  // A message keeps its id until it is saved, so "try again" after a lost answer cannot post it twice.
  const unsent = useRef<{ text: string; id: string } | null>(null)

  if (!tripId || goesOut !== true) return { emailGroup: null }
  return {
    emailGroup: {
      send: async (message: string) => {
        const text = `${tripId} ${kind} ${message}`
        if (unsent.current?.text !== text) unsent.current = { text, id: newClientId() }
        const { error } = await callRpc('tell_group', { p_trip_id: tripId, p_kind: kind, p_body: message, p_client_id: unsent.current.id })
        if (error) {
          if (error.hint === 'not_sending') void client.invalidateQueries({ queryKey: key })
          throw Object.assign(new Error(error.hint ? error.message : 'Check your signal and try again.'), { hint: error.hint })
        }
        unsent.current = null
      },
    },
  }
}
