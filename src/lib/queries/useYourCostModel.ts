import { useTripToday } from '../time'
import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useAuth } from '../../hooks/useAuth'
import { useParticipants } from './useTrip'
import { useSections, useVotes } from './usePlanning'
import { useTimeline } from './useTimeline'
import { useBookings } from './useBookings'
import { useExpenses } from './useExpenses'
import { getFXRate, type Currency } from '../currency'
import { buildYourCost, readEventCost, yourCostHeadline, type YourCostModel } from '../cost/yourCost'
import { inScopeHeadcount } from '../../features/people/lib/inScopePeople'
import { viewerReply } from '../../features/people/lib/viewerReply'
import { isConfirmationEnabled } from '../tripStatus'
import type { Trip } from '../../types'

/** Latest cached rates (base per 1 unit) for every non-base currency a price uses. */
function useFxRates(base: string, currencies: string[], date: string): Record<string, number> {
  const key = [...currencies].sort().join(',')
  const { data } = useQuery({
    queryKey: ['fx-latest', base, key, date],
    enabled: currencies.length > 0,
    staleTime: 60 * 60 * 1000,
    queryFn: async (): Promise<Record<string, number>> => {
      const entries = await Promise.all(
        currencies.map(async (c) => {
          const r = await getFXRate(date, c as Currency, base as Currency).catch(() => null)
          return [c, r?.rate ?? null] as const
        })
      )
      return Object.fromEntries(entries.filter((e): e is readonly [string, number] => e[1] != null))
    },
  })
  return data ?? {}
}

/** Everything the Your cost card needs, from the already-keyed TanStack queries. */
export function useYourCostModel(trip: Trip): { model: YourCostModel | null; isLoading: boolean } {
  const { user } = useAuth()
  const { data: participants = [] } = useParticipants(trip.id)
  const { data: sections, isLoading: sectionsLoading } = useSections(trip.id)
  const { data: votes } = useVotes(trip.id)
  const { data: events } = useTimeline(trip.id)
  const { data: bookings } = useBookings(trip.id)
  const { data: money, isLoading: expensesLoading } = useExpenses(trip.id)

  const base = trip.base_currency || 'GBP'
  const headcount = useMemo(() => inScopeHeadcount(participants, isConfirmationEnabled(trip)), [participants, trip])

  const foreign = useMemo(() => {
    const set = new Set<string>()
    for (const s of sections ?? []) for (const o of s.options) if (o.currency && o.currency !== base) set.add(o.currency)
    // Booking currencies need rates too, or a foreign-currency booking could never join the total.
    for (const b of bookings ?? []) if (b.currency && b.currency !== base) set.add(b.currency)
    for (const e of events ?? []) {
      const c = readEventCost(e.metadata)
      if (c && c.currency !== base) set.add(c.currency)
    }
    if (trip.accommodation_cost_currency && trip.accommodation_cost_currency !== base) set.add(trip.accommodation_cost_currency)
    return [...set]
  }, [sections, events, bookings, base, trip.accommodation_cost_currency])
  // The rate of the day it is on the trip's calendar, as "finished" is.
  const fxRates = useFxRates(base, foreign, useTripToday(trip))

  const organizerName = useMemo(() => {
    const organizer = participants.find((p) => p.role === 'organizer')
    return organizer?.user?.full_name?.split(' ')[0] ?? null
  }, [participants])

  const model = useMemo(() => {
    if (!sections) return null
    return buildYourCost({
      // with its time zone: "finished" is asked on the trip's calendar, as the header does
      trip: Object.assign({
        start_date: trip.start_date,
        end_date: trip.end_date,
        // "Finished" is by the trip's own calendar, as the header says it (not yet in database.types.ts).
        ...{ time_zone: (trip as { time_zone?: string | null }).time_zone ?? null },
        status: trip.status,
        base_currency: base,
        estimated_accommodation_cost: trip.estimated_accommodation_cost,
        accommodation_cost_currency: trip.accommodation_cost_currency,
      }, { time_zone: (trip as { time_zone?: string | null }).time_zone }),
      userId: user?.id ?? null,
      headcount,
      sections,
      votes: votes ?? [],
      events: events ?? [],
      bookings: bookings ?? [],
      expenses: money?.expenses,
      participantUserIds: participants.map((p) => p.user_id),
      participants: participants.length > 0 ? participants : undefined,
      fxRates,
      organizerName,
      confirmationEnabled: isConfirmationEnabled(trip),
      viewerReply: viewerReply(trip, participants, user?.id),
    })
  }, [sections, votes, events, bookings, money, participants, headcount, fxRates, trip, base, user?.id, organizerName])

  return { model, isLoading: sectionsLoading || expensesLoading }
}

/**
 * The "Your cost" headline for places that quote it in a sentence (the RSVP
 * "What 'I'm in' means" step). Null until the plan has real prices: the
 * organizer's rough estimate is quoted separately, under its own name.
 */
export function useYourCostHeadline(trip: Trip): string | null {
  const { model } = useYourCostModel(trip)
  if (!model || model.isEmpty) return null
  if (model.mode === 'estimate' && model.lines.every((l) => l.kind === 'estimate')) return null
  return yourCostHeadline(model)
}

/** The organizer's rough figure in the trip's base currency (same rate as the Your-cost model), for the RSVP step. */
export function useRoughConversion(trip: Trip): { baseCurrency: string; convertedBase: number | null } | null {
  const { model } = useYourCostModel(trip)
  if (!model) return null
  const line = model.lines.find((l) => l.kind === 'estimate')
  return { baseCurrency: model.currency, convertedBase: line?.low ?? null }
}
