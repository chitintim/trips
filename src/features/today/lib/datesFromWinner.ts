/** The two writes of "set the trip dates from the winner": the question closes first, then the trip takes the dates. */
import { buildDecisionMetadata } from '../../decisions/lib/closeDecision'
import { mergeChaseSettingsJson } from './datePoll'
import type { Json } from '../../../types/database.types'

export function buildDatePollClose(metadata: Json | null | undefined, winnerOptionId: string) {
  return { status: 'completed' as const, metadata: buildDecisionMetadata(metadata as Json, { decided_option_id: winnerOptionId }) }
}

export function buildDatesFromWinner(chaseSettings: Json | null | undefined, range: { start: string; end: string }) {
  return { start_date: range.start, end_date: range.end, chase_settings: mergeChaseSettingsJson(chaseSettings as Json, { dates_pending: null, dates_section_id: null }) }
}
