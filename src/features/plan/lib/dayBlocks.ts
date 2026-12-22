// How the Days list is laid out: which days get their own section, and which empty days are told in one heading. Pure.
import { formatDay } from '../../../lib/time/format'

export type DayBlock = { kind: 'day'; date: string } | { kind: 'gap'; from: string; to: string }

/**
 * A section per day that has something on it; a run of empty days becomes one block. `keep` (today, on the trip) always gets a section of its own,
 * empty or not. `dates` are consecutive trip days, in order.
 */
export function dayBlocks(dates: readonly string[], hasContent: (date: string) => boolean, keep?: string | null): DayBlock[] {
  const out: DayBlock[] = []
  for (const date of dates) {
    if (date === keep || hasContent(date)) {
      out.push({ kind: 'day', date })
      continue
    }
    const last = out[out.length - 1]
    if (last?.kind === 'gap') last.to = date
    else out.push({ kind: 'gap', from: date, to: date })
  }
  return out
}

/** "Tue 26 Jan", "Tue 26 to Thu 28 Jan", or "Sat 30 Jan to Mon 1 Feb". */
export function dayRangeLabel(from: string, to: string): string {
  if (from === to) return formatDay(from)
  const start = formatDay(from)
  const sameMonth = from.slice(0, 7) === to.slice(0, 7)
  return `${sameMonth ? start.split(' ').slice(0, 2).join(' ') : start} to ${formatDay(to)}`
}
