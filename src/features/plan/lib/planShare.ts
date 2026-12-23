/**
 * The plan as words, to send to the group, and the line that says what changed. Pure.
 *
 * References and codes are never in it (they are scrubbed even out of a title someone typed them into), and neither is a person's "just me" entry.
 */
import { formatDay, formatTime } from '../../../lib/time/format'
import { isTravelDetailsEvent } from '../../people/lib/travelDetails'
import type { TimelineEvent } from '../../../types'

export const LEFT_OUT = 'References are left out. Open the trip to see them.'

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

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Takes every reference and code out of a text. */
export function withoutSecrets(text: string, secrets: ReadonlyArray<string | null | undefined>): string {
  let out = text
  for (const secret of secrets) {
    const s = secret?.trim()
    if (!s || s.length < 3) continue
    out = out.replace(new RegExp(`(?<![A-Za-z0-9])(?:ref(?:erence)?[ :]+)?${escape(s)}(?![A-Za-z0-9])`, 'gi'), '')
  }
  return out === text ? text : out.replace(/\(\s*\)/g, '').replace(/[ \t]{2,}/g, ' ').replace(/ +([,.])/g, '$1').replace(/[ ,·:-]+$/gm, '')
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

/** One day or one thing: a heading, a line each, the link, and the sentence about what is left out. */
export function dayMessage(tripName: string, lines: ReadonlyArray<ShareLine>, link: string, secrets: ReadonlyArray<string | null | undefined>): string {
  const date = lines[0]?.date
  const heading = date ? `${tripName}, ${formatDay(date)}` : tripName
  return `${withoutSecrets([heading, ...ordered(lines).map(shareLine)].join('\n'), secrets)}\n\n${link}\n${LEFT_OUT}`
}

export function planMessage(tripName: string, lines: ReadonlyArray<ShareLine>, link: string, secrets: ReadonlyArray<string | null | undefined>): string {
  const days = new Map<string, string[]>()
  for (const line of ordered(lines)) if (line.date) days.set(line.date, [...(days.get(line.date) ?? []), shareLine(line)])
  const body = [...days].map(([date, rows]) => [formatDay(date), ...rows].join('\n')).join('\n\n')
  return `${withoutSecrets(`${tripName}: the plan\n\n${body}`, secrets)}\n\n${link}\n${LEFT_OUT}`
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
  const lead = `Change to ${input.tripName}: ${input.title}`
  let said: string
  if (!after) {
    said = `${lead} on ${formatDay(before.date)}${!before.allDay && before.startTime ? ` at ${clock(before.startTime)}` : ''} is off.`
  } else {
    const endToo = clock(before.startTime) === clock(after.startTime) && clock(before.endTime) !== clock(after.endTime)
    const time = (m: PlanMoment) => (m.allDay ? 'all day' : !m.startTime ? '' : endToo && m.endTime ? `${clock(m.startTime)} to ${clock(m.endTime)}` : clock(m.startTime))
    const when = (m: PlanMoment) => [formatDay(m.date), time(m)].filter(Boolean).join(', ')
    const was = before.date === after.date && time(before) ? time(before) : when(before)
    said = `${lead} is now ${when(after)} (was ${was}).`
  }
  return `${withoutSecrets(said, input.secrets ?? [])} ${input.link}`
}
