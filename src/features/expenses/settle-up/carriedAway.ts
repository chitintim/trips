/**
 * Debts of this trip that were brought into another one. They are paid there, so this trip stops asking for them (review 132 S1). The figure itself still
 * includes them until the database's ledger takes them off too, so it says so beside it.
 */
import { useQuery } from '@tanstack/react-query'
import { supabase } from '../../../lib/supabase'
import { formatMoneyMinor } from '../lib/formatMoney'
import { toMinorUnits } from '../../../lib/money'

export interface CarriedAway {
  from: string
  to: string
  amountMinor: number
  currency: string
  /** The trip it was brought into, when this viewer can see its name. */
  into: string
}

export function useCarriedAway(tripId: string | undefined): CarriedAway[] {
  const { data } = useQuery({
    queryKey: ['carryoverCandidates', 'away', tripId] as const,
    queryFn: async (): Promise<CarriedAway[]> => {
      const { data: rows, error } = await supabase.from('settlement_carryovers').select('*').eq('source_trip_id', tripId as string)
      if (error) throw error
      if (!rows?.length) return []
      const { data: trips } = await supabase.from('trips').select('id, name').in('id', [...new Set(rows.map((r) => r.trip_id))])
      return rows.map((r) => ({
        from: r.from_user_id,
        to: r.to_user_id,
        amountMinor: toMinorUnits(r.amount, r.currency),
        currency: r.currency,
        into: (Array.isArray(trips) ? trips : []).find((t) => t.id === r.trip_id)?.name || 'another trip',
      }))
    },
    enabled: !!tripId,
  })
  return Array.isArray(data) ? data : NONE
}

const NONE: CarriedAway[] = []

/** Somebody whose debt here was moved is not offered a button to pay it, or be reminded of it, a second time. */
export const hasMoved = (moved: CarriedAway[], debtorId: string) => moved.some((m) => m.from === debtorId)

/** One line for each moved debt the viewer is a party to. */
export function movedLines(moved: CarriedAway[], viewerId: string | undefined, nameOf: (id: string) => string): string[] {
  return moved
    .filter((m) => m.from === viewerId || m.to === viewerId)
    .map((m) => {
      const what = formatMoneyMinor(m.amountMinor, m.currency)
      return m.from === viewerId
        ? `${what} you owed ${nameOf(m.to)} here was moved to ${m.into}. Pay it there, not here.`
        : `${what} ${nameOf(m.from)} owed you here was moved to ${m.into}. It is paid there, not here.`
    })
}
