/**
 * Keeps one read-tool result inside the size budget WITHOUT ever slicing the JSON text.
 *
 * Shape of a bounded result: the summary fields first (totals, who owes what, counts, deadlines), then each
 * list, row by row, until the budget is used. A list that did not fit is followed by a marker
 * `"truncated": { shown, total }` and one plain sentence saying what was left out and how to ask for the rest
 * (an `offset` argument). The result is always valid JSON.
 */
import { TOOL_RESULT_BUDGET_CHARS, type Truncated } from '../../toolBudget.ts'

/** Room kept for the markers and notes the helper adds after the lists. */
const MARKER_RESERVE = 320

const size = (v: unknown): number => JSON.stringify(v).length

export interface BoundedList {
  /** Key of the list in the result (for example `events`). */
  key: string
  /** Every row there is (already in the order they should be shown). Rows before `offset` are skipped. */
  rows: unknown[]
  /** Where to start (an `offset` the model asked for). Default 0. */
  offset?: number
  /** Marker key (default `truncated`). With two lists in one result, give the second a different one. */
  truncatedKey?: string
  /** Plain words for what this list holds, used in the note ("rows", "events"...). */
  noun: string
  /** What argument to use for the next page, for example `offset`. */
  offsetArg?: string
  /** Where else the rest can be found when there is no offset argument (a tool name or a narrower question). */
  rest?: string
  /** Never show more than this many rows at once, even if they would fit. */
  maxRows?: number
  /** Share of what is left that this list may take (default 1 = all of it). */
  share?: number
}

/**
 * Summary first, then the lists in the order given. A list takes rows until it has used its share of the space
 * that is left; later lists get whatever earlier ones did not use.
 */
export function boundedResult(summary: Record<string, unknown>, lists: BoundedList[], budget = TOOL_RESULT_BUDGET_CHARS): Record<string, unknown> {
  const out: Record<string, unknown> = { ...summary }
  const markers: Record<string, unknown> = {}
  const notes: string[] = []
  let used = size(summary) + MARKER_RESERVE * lists.length
  for (const l of lists) {
    const offset = Math.max(0, Math.min(l.offset ?? 0, l.rows.length))
    const left = Math.max(0, budget - used)
    const cap = Math.floor(left * (l.share ?? 1))
    const shown: unknown[] = []
    let spent = l.key.length + 6
    for (let i = offset; i < l.rows.length; i++) {
      const s = size(l.rows[i]) + 1
      if (spent + s > cap || shown.length >= (l.maxRows ?? Infinity)) break
      shown.push(l.rows[i])
      spent += s
    }
    out[l.key] = shown
    used += spent
    const total = l.rows.length
    if (shown.length < total - offset || offset > 0) {
      const t: Truncated = { shown: shown.length, total }
      markers[l.truncatedKey ?? 'truncated'] = t
      const next = offset + shown.length
      const more = l.offsetArg ? `To see more, ask again with ${l.offsetArg} ${next}.` : `For the rest, ${l.rest ?? 'ask a narrower question'}.`
      notes.push(
        shown.length === 0 && next < total
          ? `Not even one of the ${total} ${l.noun} fits in one answer; narrow the request.`
          : offset > 0
            ? `${l.noun}: showing ${shown.length} from number ${offset + 1} of ${total}.${next < total ? ` ${more}` : ''}`
            : `Only the first ${shown.length} of ${total} ${l.noun} are shown. Say so, and do not guess the rest. ${more}`
      )
    }
  }
  Object.assign(out, markers)
  if (notes.length > 0) out.note = notes.join(' ')
  return out
}

/** Offset argument as the tools take it: whole number from 0, null = start. */
export function offsetOf(v: number | null | undefined): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0
}
