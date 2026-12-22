// The person's own calendar-subscribe links (database functions of 20261223100000_calendar_links.sql) and the addresses that add one to a calendar app.
import { callRpc } from '../../lib/callRpc'
import { friendlyError } from '../../lib/errors/friendlyError'

export interface CalendarLink {
  id: string
  trip_id: string | null
  created_at: string
  last_fetched_at: string | null
}

const fail = (error: unknown) => {
  const f = friendlyError(error)
  return new Error([f.title, f.next].filter(Boolean).join(' '))
}

export async function listCalendarLinks(): Promise<CalendarLink[]> {
  const { data, error } = await callRpc<CalendarLink[]>('calendar_links_list', {})
  if (error) throw fail(error)
  return data ?? []
}

/** Makes a new link for a trip (null = all trips); any earlier one for the same scope stops working. The secret is only ever returned here. */
export async function createCalendarLink(tripId: string | null): Promise<{ id: string; url: string }> {
  const { data, error } = await callRpc<{ id: string; token: string }>('calendar_link_create', { p_trip_id: tripId })
  if (error || !data) throw fail(error)
  return { id: data.id, url: feedUrl(data.token) }
}

export async function revokeCalendarLink(id: string): Promise<void> {
  const { error } = await callRpc('calendar_link_revoke', { p_id: id })
  if (error) throw fail(error)
}

export function feedUrl(token: string, base: string = import.meta.env.VITE_SUPABASE_URL as string): string {
  return `${base.replace(/\/+$/, '')}/functions/v1/trip-calendar/${token}.ics`
}

/** webcal:// opens the subscribe screen of Apple Calendar (and of other calendar apps that register it). */
export const webcalUrl = (url: string): string => url.replace(/^https?:\/\//, 'webcal://')

/** Google Calendar's "add this address" screen. */
export const googleCalendarUrl = (url: string): string => `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcalUrl(url))}`
