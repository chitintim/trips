import { useRef } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../supabase'
import { newClientId } from '../submitGuard'
import { isRpcMissingError, toRpcError } from './useDecide'

/** Trip essentials: door code, Wi-Fi, a phone number. The values are sensitive: the database gives them only to people on the trip who are going, and to organisers. */
export type EssentialKind = 'wifi' | 'door' | 'contact' | 'other'

export interface Essential {
  id: string
  kind: EssentialKind
  label: string
  value: string
}
export type EssentialInput = Omit<Essential, 'id'> & { id?: string }

export interface UseEssentialsResult {
  /** False while the database does not have them (or the person may not see them). Draw nothing then. */
  available: boolean
  items: Essential[]
  /** Organisers only. */
  save: (input: EssentialInput) => Promise<void>
  remove: (id: string) => Promise<void>
}

export const essentialsKey = (tripId: string) => ['trip', tripId, 'essentials'] as const

/** `null`: not for this person, or the database does not have essentials yet. */
export async function fetchEssentials(tripId: string): Promise<Essential[] | null> {
  const { data, error } = await supabase.rpc('get_trip_essentials' as never, { p_trip_id: tripId } as never)
  if (error) {
    if (isRpcMissingError(error, 'get_trip_essentials')) return null
    throw toRpcError(error, "Couldn't load the codes")
  }
  return (data as Essential[] | null) ?? null
}

export async function saveEssential(tripId: string, input: EssentialInput, clientId: string): Promise<void> {
  const item = { ...(input.id ? { id: input.id } : {}), kind: input.kind, label: input.label, value: input.value }
  const { error } = await supabase.rpc('save_trip_essential' as never, { p_trip_id: tripId, p_item: item, p_client_id: clientId } as never)
  if (error) throw toRpcError(error, "Couldn't save that")
}

export async function removeEssential(id: string): Promise<void> {
  const { error } = await supabase.rpc('delete_trip_essential' as never, { p_id: id } as never)
  if (error) throw toRpcError(error, "Couldn't remove that")
}

export function useEssentials(tripId: string | undefined): UseEssentialsResult {
  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: essentialsKey(tripId ?? ''),
    queryFn: () => fetchEssentials(tripId as string),
    enabled: !!tripId,
  })
  // The same new item tried again (the answer was lost) keeps its id, so the database answers instead of adding it twice.
  const ids = useRef(new Map<string, string>())
  const refresh = () => queryClient.invalidateQueries({ queryKey: essentialsKey(tripId ?? '') })
  const save = useMutation({
    mutationFn: async (input: EssentialInput) => {
      const what = JSON.stringify([input.id, input.kind, input.label, input.value])
      const clientId = ids.current.get(what) ?? newClientId()
      ids.current.set(what, clientId)
      await saveEssential(tripId as string, input, clientId)
      ids.current.delete(what)
    },
    onSettled: refresh,
  })
  const remove = useMutation({ mutationFn: removeEssential, onSettled: refresh })
  return {
    available: Array.isArray(query.data),
    items: query.data ?? [],
    save: save.mutateAsync,
    remove: remove.mutateAsync,
  }
}
