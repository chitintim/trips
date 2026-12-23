import { callRpc } from '../../../lib/callRpc'

export interface InvitationPreview {
  trip_name: string
  location: string
  start_date: string
  end_date: string
  accent_seed: string
  estimated_cost: number | null
  cost_currency: string | null
  confirmed_count: number
  organizer_first_name: string | null
  // Absent until the database sends them (P16); nothing is drawn for one that is absent.
  capacity?: number | null
  places_left?: number | null
  is_full?: boolean | null
  /** 'YYYY-MM-DD'. */
  reply_by?: string | null
  organizer_message?: string | null
}

/**
 * `get_invitation_preview` is a post-codegen RPC (see
 * supabase/migrations/20260707130000_invitation_preview.sql) — the generated
 * Database types don't know it yet, hence the narrow local typing here.
 * Returns zero rows for invalid/used/expired codes. Routed through callRpc
 * (src/lib/callRpc.ts), which guarantees this never throws (a thrown
 * client-side exception used to be swallowed by useQuery into an
 * indistinguishable "invalid" dead end with zero trace, which is exactly
 * what made the 2026-07-10 incident hard to diagnose — callRpc now reports
 * every failure via reportError instead) and always calls
 * `supabase.rpc(...)` as a direct method call, so the detached-`this`
 * footgun that bit this exact call site on 2026-07-10 is structurally
 * avoided rather than relying on a comment.
 */
export async function fetchInvitationPreview(code: string): Promise<InvitationPreview | null> {
  const { data, error } = await callRpc<InvitationPreview[]>('get_invitation_preview', { p_code: code })
  if (error) return null // treat any failure as "not a valid invitation"
  const rows = Array.isArray(data) ? data : []
  return rows[0] ?? null
}
