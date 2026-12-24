/**
 * The plan as words, to send to the group, and the line that says what changed. Pure.
 *
 * References and codes are never in it (they are scrubbed even out of a title someone typed them into), and neither is a person's "just me" entry.
 */
import { formatDay, formatTime } from '../../../lib/time/format'
import { isTravelDetailsEvent } from '../../people/lib/travelDetails'
import { withoutSecrets } from '../../../lib/share/secrets'
import type { TimelineEvent } from '../../../types'

export { withoutSecrets }

/** Before the link, when something was left out of the words. */
export const LEFT_OUT = "Booking numbers and codes aren't in this message. They're in the app:"
/** Before the link, when nothing was. */
export const LATEST = 'The latest is in the app:'

export interface ShareLine {
  date: string | null
  time: string | null
  title: string
  placeName?: string | null
  address?: string | null
}

/** An entry one person made or was given for themselves alone. Their journey is not one: the group meets them from it. */
export function isJustOnePerson(event: Pick<TimelineEvent, 'participant_ids' | 'metadata'> | undefined): boolean {
  return !!event && event.participant_ids?.length === 1 && !isTravelDetailsEvent(event)
}

/** "09:00 Avalanche course, Hakuba 47, 12 Snow Street". */
export function shareLine(line: ShareLine): string {
  const name = line.placeName?.trim()
  const address = line.address?.trim()
  const parts = [`${line.time ? `${formatTime(line.time)} ` : ''}${line.title}`]
  if (name && !line.title.includes(name)) parts.push(name)
  if (address && address !== name) parts.push(address)
  return parts.join(', ')
}

const ordered = (lines: ReadonlyArray<ShareLine>) => [...lines].sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999') || (a.time ?? '').localeCompare(b.time ?? ''))

/** The words with what is secret taken out, the sentence that says which of the two it is, and the link alone on the last line. */
function closed(words: string, link: string, secrets: ReadonlyArray<string | null | undefined>): string {
  const sent = withoutSecrets(words, secrets)
  return `${sent}\n\n${sent === words ? LATEST : LEFT_OUT}\n${link}`
}

/** One day or one thing: a heading, a line each, the link, and the sentence about what is left out. */
export function dayMessage(tripName: string, lines: ReadonlyArray<ShareLine>, link: string, secrets: ReadonlyArray<string | null | undefined>): string {
  const date = lines[0]?.date
  const heading = date ? `${tripName}, ${formatDay(date)}` : tripName
  return closed([heading, ...ordered(lines).map(shareLine)].join('\n'), link, secrets)
}

export function planMessage(tripName: string, lines: ReadonlyArray<ShareLine>, link: string, secrets: ReadonlyArray<string | null | undefined>): string {
  const days = new Map<string, string[]>()
  for (const line of ordered(lines)) if (line.date) days.set(line.date, [...(days.get(line.date) ?? []), shareLine(line)])
  const body = [...days].map(([date, rows]) => [formatDay(date), ...rows].join('\n')).join('\n\n')
  return closed(`${tripName}: the plan\n\n${body}`, link, secrets)
}

export interface PlanMoment {
  date: string
  startTime: string | null
  endTime: string | null
  allDay: boolean
}

const clock = (t: string | null) => (t ? formatTime(t) : '')

/** Whether the day or the time differs; a new title or note is not a change to tell. */
export function isMoved(before: PlanMoment, after: PlanMoment): boolean {
  return before.date !== after.date || before.allDay !== after.allDay || (!after.allDay && (clock(before.startTime) !== clock(after.startTime) || clock(before.endTime) !== clock(after.endTime)))
}

/** `after` null = it was removed. */
export function changeMessage(input: { tripName: string; title: string; before: PlanMoment; after: PlanMoment | null; link: string; secrets?: ReadonlyArray<string | null | undefined> }): string {
  const { before, after } = input
  const lead = `${input.title} on ${input.tripName}`
  let said: string
  if (!after) {
    said = `${lead}, ${formatDay(before.date)}${!before.allDay && before.startTime ? ` at ${clock(before.startTime)}` : ''}, is off.`
  } else {
    const endToo = clock(before.startTime) === clock(after.startTime) && clock(before.endTime) !== clock(after.endTime)
    const time = (m: PlanMoment) => (m.allDay ? 'all day' : !m.startTime ? '' : endToo && m.endTime ? `${clock(m.startTime)} to ${clock(m.endTime)}` : clock(m.startTime))
    const when = (m: PlanMoment) => [formatDay(m.date), time(m)].filter(Boolean).join(', ')
    const was = before.date === after.date && time(before) ? time(before) : when(before)
    said = `${lead} is now ${when(after)} (it was ${was}).`
  }
  return `${withoutSecrets(said, input.secrets ?? [])}\n${input.link}`
}
