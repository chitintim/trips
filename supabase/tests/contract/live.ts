/** The trip's rows as the screens hold them, read straight from the database (the reads are not what is under test). */
import type { ExpenseWithDetails } from '../../../src/lib/queries/useExpenses'
import type { Settlement, SettlementCarryover } from '../../../src/lib/queries/useSettlements'
import type { LiveData } from '../../../src/features/chat/actions/types'
import { sb } from './world'

const json = async <T>(sql: string, params: unknown[]) => (await sb.admin<{ v: T }>(`select to_jsonb(x) as v from (${sql}) x`, params)).map((r) => r.v)

export async function moneyOf(trip: string) {
  const expenses = await json<ExpenseWithDetails>(
    `select e.*, coalesce((select jsonb_agg(s) from public.expense_splits s where s.expense_id = e.id), '[]') as splits,
            coalesce((select jsonb_agg(l order by l.line_number) from public.expense_line_items l where l.expense_id = e.id), '[]') as line_items,
            coalesce((select jsonb_agg(c) from public.expense_item_claims c where c.expense_id = e.id), '[]') as claims,
            (select to_jsonb(k) from public.expense_allocation_links k where k.expense_id = e.id limit 1) as allocation_link, '[]'::jsonb as expected_participants
       from public.expenses e where e.trip_id = $1`, [trip])
  const settlements = await json<Settlement>(`select * from public.settlements where trip_id = $1 order by created_at`, [trip])
  const carryovers = await json<SettlementCarryover>(`select * from public.settlement_carryovers where trip_id = $1`, [trip])
  const responses = await json<never>(`select r.* from public.expense_claim_responses r join public.expenses e on e.id = r.expense_id where e.trip_id = $1`, [trip])
  return { expenses, settlements, carryovers, responses }
}

export async function liveOf(trip: string, userId: string): Promise<LiveData> {
  const [t] = await json<Record<string, never>>(`select * from public.trips where id = $1`, [trip])
  const participants = await json<Record<string, unknown>>(`select p.*, to_jsonb(u) as user from public.trip_participants p join public.users u on u.id = p.user_id where p.trip_id = $1`, [trip])
  const sections = await json<Record<string, unknown>>(
    `select s.*, coalesce((select jsonb_agg(to_jsonb(o) || jsonb_build_object('selections', coalesce((select jsonb_agg(x) from public.selections x where x.option_id = o.id), '[]')) order by o.order_index, o.created_at)
                              from public.options o where o.section_id = s.id), '[]') as options
       from public.planning_sections s where s.trip_id = $1 order by s.order_index, s.created_at`, [trip])
  const votes = await json<never>(`select v.* from public.option_votes v join public.options o on o.id = v.option_id join public.planning_sections s on s.id = o.section_id where s.trip_id = $1`, [trip])
  const passes = await json<never>(`select p.* from public.question_passes p join public.planning_sections s on s.id = p.section_id where s.trip_id = $1`, [trip])
  const actions = await json<never>(`select a.*, coalesce((select jsonb_agg(c) from public.trip_action_completions c where c.action_id = a.id), '[]') as trip_action_completions from public.trip_actions a where a.trip_id = $1`, [trip])
  const checklists = await json<never>(`select * from public.trip_checklists where trip_id = $1`, [trip])
  const events = await json<never>(`select * from public.trip_timeline_events where trip_id = $1`, [trip])
  return {
    userId, tripId: trip, frozen: !!t.settlement_snapshot, finished: false, baseCurrency: t.base_currency, canManage: participants.some((p) => p.user_id === userId && p.role === 'organizer'),
    todoWho: true,
    roster: participants.map((p) => ({ user_id: p.user_id as string, name: (p.user as { full_name: string }).full_name, active: p.active !== false, confirmation_status: p.confirmation_status as string })),
    sections: sections as never, votes, passes, actions, checklists, events, trip: t as never, participants: participants as never, money: await moneyOf(trip),
  }
}
