import { supabase } from '../supabase'
import type { Tables } from '../../types/database.types'
import { fetchAll } from './fetchAll'

/** Every settlement of the trip, read page by page. Lives in its own small file so the expenses read can use it without pulling in the settlement mutations. */
export async function fetchSettlements(tripId: string): Promise<Tables<'settlements'>[]> {
  return fetchAll<Tables<'settlements'>>((from, to) => supabase.from('settlements').select('*').eq('trip_id', tripId).order('created_at').order('id').range(from, to))
}
