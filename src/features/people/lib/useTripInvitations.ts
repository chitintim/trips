import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { callRpc } from '../../../lib/callRpc'
import { INVITE_LINK_DAYS, INVITE_LINK_MAX_PEOPLE, type InviteLinkState } from './inviteLink'

/**
 * Organiser invite links and "add someone who already has an account" (W4-A). All through database functions
 * (supabase/migrations/20261222140000_people_waitlist_invites.sql); the generated Database types do not know them yet, so they are typed here.
 */
export interface TripInvitation {
  id: string
  code: string
  created_by: string
  created_by_name: string
  created_at: string
  expires_at: string | null
  max_uses: number | null
  current_uses: number
  revoked_at: string | null
  multi_use: boolean
  state: InviteLinkState
}

export interface AddablePerson {
  id: string
  full_name: string | null
  first_name: string | null
  last_name: string | null
  avatar_url: string | null
  avatar_data: Record<string, unknown> | null
  /** They were on this trip before and an organiser removed them. */
  was_removed: boolean
}

const invitationsKey = (tripId: string) => ['trip', tripId, 'invitations'] as const
const addableKey = (tripId: string) => ['trip', tripId, 'addablePeople'] as const

/** The trip's invite links (organisers and site admins only; anyone else gets an error and an empty list). */
export function useTripInvitations(tripId: string, enabled: boolean) {
  return useQuery({
    queryKey: invitationsKey(tripId),
    enabled,
    queryFn: async (): Promise<TripInvitation[]> => {
      const { data, error } = await callRpc<TripInvitation[]>('list_trip_invitations', { p_trip_id: tripId })
      if (error) throw new Error(error.message)
      return (data ?? []).filter((i) => i.multi_use)
    },
  })
}

interface CreatedInvitationRow {
  invitation_id: string
  code: string
  expires_at: string
  max_uses: number
}

export function useCreateTripInvitation(tripId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (opts: { maxUses?: number; days?: number } = {}) => {
      const { data, error } = await callRpc<CreatedInvitationRow[]>('create_trip_invitation', {
        p_trip_id: tripId,
        p_max_uses: opts.maxUses ?? INVITE_LINK_MAX_PEOPLE,
        p_days: opts.days ?? INVITE_LINK_DAYS,
      })
      if (error) throw new Error(error.message)
      const row = Array.isArray(data) ? data[0] : data
      if (!row?.code) throw new Error("We couldn't make the link. Please try again.")
      return row
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: invitationsKey(tripId) }),
  })
}

export function useRevokeInvitation(tripId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (invitationId: string) => {
      const { error } = await callRpc('revoke_invitation', { p_id: invitationId })
      if (error) throw new Error(error.message)
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: invitationsKey(tripId) }),
  })
}

/** People an organiser can add: names only, never email. `enabled` keeps it from running until the picker is opened. */
export function useAddablePeople(tripId: string, enabled: boolean) {
  return useQuery({
    queryKey: addableKey(tripId),
    enabled,
    staleTime: 0,
    queryFn: async (): Promise<AddablePerson[]> => {
      const { data, error } = await callRpc<AddablePerson[]>('list_addable_people', { p_trip_id: tripId })
      if (error) throw new Error(error.message)
      return data ?? []
    },
  })
}
