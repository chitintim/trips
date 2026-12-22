// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithProviders } from '../../test/renderWithProviders'
import { resetSupabaseMock, supabaseMock } from '../../test/supabaseMock'
import { CalendarLinkPanel } from './CalendarLinkPanel'
import { feedUrl, googleCalendarUrl, webcalUrl } from './links'

vi.mock('../../lib/supabase', async () => (await import('../../test/supabaseMock')).supabaseModule())

const TRIP = 't1'
const TOKEN = 'ab'.repeat(32)
let links: Array<Record<string, unknown>> = []

beforeEach(() => {
  resetSupabaseMock()
  links = []
  supabaseMock.rpc.mockImplementation(async (name: string, args: { p_trip_id?: string | null; p_id?: string }) => {
    if (name === 'calendar_links_list') return { data: links, error: null }
    if (name === 'calendar_link_create') {
      links = [{ id: 'l2', trip_id: args.p_trip_id ?? null, created_at: '2026-12-01T10:00:00Z', last_fetched_at: null }]
      return { data: { id: 'l2', token: TOKEN }, error: null }
    }
    if (name === 'calendar_link_revoke') {
      links = links.filter((l) => l.id !== args.p_id)
      return { data: true, error: null }
    }
    return { data: null, error: { message: 'unexpected' } }
  })
})
afterEach(cleanup)

describe('calendar addresses', () => {
  it('builds the feed, webcal and Google addresses', () => {
    const url = feedUrl(TOKEN, 'https://x.supabase.co/')
    expect(url).toBe(`https://x.supabase.co/functions/v1/trip-calendar/${TOKEN}.ics`)
    expect(webcalUrl(url)).toBe(`webcal://x.supabase.co/functions/v1/trip-calendar/${TOKEN}.ics`)
    expect(googleCalendarUrl(url)).toBe(`https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcalUrl(url))}`)
  })
})

describe('CalendarLinkPanel', () => {
  it('makes a link for the trip and offers Apple, Google and copy, once', async () => {
    renderWithProviders(<CalendarLinkPanel tripId={TRIP} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Make my calendar link' }))
    const apple = await screen.findByRole('link', { name: 'Add to Apple Calendar' })
    expect(apple.getAttribute('href')).toMatch(/^webcal:\/\/.+\.ics$/)
    expect(screen.getByRole('link', { name: 'Add to Google Calendar' }).getAttribute('href')).toContain('calendar.google.com')
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeTruthy()
    expect(screen.getByText(/Google Calendar can take up to a day to show changes/)).toBeTruthy()
    expect(supabaseMock.rpc).toHaveBeenCalledWith('calendar_link_create', { p_trip_id: TRIP })
  })

  it('shows an existing link without its address, and turns it off after a second tap', async () => {
    links = [{ id: 'l1', trip_id: TRIP, created_at: '2026-12-01T10:00:00Z', last_fetched_at: '2026-12-02T10:00:00Z' }]
    renderWithProviders(<CalendarLinkPanel tripId={TRIP} />)
    expect(await screen.findByText(/A link is on, made/)).toBeTruthy()
    expect(screen.queryByRole('textbox')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Turn this link off' }))
    expect(supabaseMock.rpc).not.toHaveBeenCalledWith('calendar_link_revoke', expect.anything())
    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Make my calendar link' })).toBeTruthy())
    expect(supabaseMock.rpc).toHaveBeenCalledWith('calendar_link_revoke', { p_id: 'l1' })
  })

  it('keeps the all-trips link apart from a trip link', async () => {
    links = [{ id: 'l1', trip_id: TRIP, created_at: '2026-12-01T10:00:00Z', last_fetched_at: null }]
    renderWithProviders(<CalendarLinkPanel tripId={null} />)
    expect(await screen.findByRole('button', { name: 'Make my calendar link' })).toBeTruthy()
  })
})
