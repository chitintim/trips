// @vitest-environment happy-dom
import { StrictMode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UnsubscribePage } from './UnsubscribePage'
import { UNSUBSCRIBE_TOKEN_KEY } from './unsubscribeToken'

// the function's own code, loaded by name so that the app's type check does not take the Deno side in
const HANDLER = '../../../supabase/functions/email-unsubscribe/handler.ts'
const { stillComes } = (await import(/* @vite-ignore */ HANDLER)) as {
  stillComes: (scope: 'all' | 'trip' | 'personal', now: { reminders: boolean; personal: boolean | null } | null, everything?: boolean) => string
}

type Reply = { status: number; body: unknown } | 'network'
let replies: Reply[] = []
const calls: Array<{ url: string; body: { t: string; action: string } }> = []

beforeEach(() => {
  replies = []
  calls.length = 0
  sessionStorage.clear()
  window.history.replaceState(null, '', '/unsubscribe#t=tok-1')
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body)) })
    const r = replies.shift() ?? 'network'
    if (r === 'network') throw new TypeError('Failed to fetch')
    return new Response(JSON.stringify(r.body), { status: r.status })
  })
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

const reply = (state: string, scope = 'trip', tripName: string | null = 'Alps week'): Reply => ({ status: 200, body: { ok: true, state, scope, tripName } })
const open = () => render(<StrictMode><MemoryRouter><UnsubscribePage /></MemoryRouter></StrictMode>)

describe('UnsubscribePage', () => {
  it('opening only checks, takes the token out of the address, and changes nothing until the button', async () => {
    // StrictMode runs the load effect twice: both are checks.
    replies = [reply('confirm'), reply('confirm'), reply('stopped'), reply('resumed')]
    open()
    expect(await screen.findByText('Stop reminder emails about Alps week?')).toBeTruthy()
    expect(calls.every((c) => c.body.action === 'check' && c.body.t === 'tok-1')).toBe(true)
    expect(calls.every((c) => !c.url.includes('tok-1'))).toBe(true)
    expect(window.location.hash).toBe('')
    expect(sessionStorage.getItem(UNSUBSCRIBE_TOKEN_KEY)).toBe('tok-1')

    fireEvent.click(screen.getByRole('button', { name: 'Stop reminders about Alps week' }))
    expect(await screen.findByText('Done. No more reminder emails about Alps week.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Turn them back on' }))
    expect(await screen.findByText('Reminder emails about Alps week are on again.')).toBeTruthy()
    expect(calls.map((c) => c.body.action).filter((a) => a !== 'check')).toEqual(['stop', 'resume'])
  })

  it('words the everything scope', async () => {
    replies = [reply('confirm', 'all', null), reply('confirm', 'all', null)]
    open()
    expect(await screen.findByText('Stop all emails from Trips?')).toBeTruthy()
    // With one switch on the server, stopping it stops these too: said before the button.
    expect(screen.getByText("Without these you won't hear when somebody sends you money, when there's a receipt to look at, or when you're offered a place. Sign-in emails always come.")).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Stop all emails' })).toBeTruthy()
  })

  it('once the server has two switches, says what still comes, and warns for the money and places one', async () => {
    const split = (scope: string): Reply => ({ status: 200, body: { ok: true, state: 'confirm', scope, tripName: null, split: true } })
    replies = [split('all'), split('all')]
    open()
    expect(await screen.findByText('Stop all reminder emails?')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Stop reminder emails' })).toBeTruthy()
    expect(screen.getByText('Still sent: somebody says they sent you money, a receipt to fill in, a place offered to you. Sign-in emails always come.')).toBeTruthy()
    cleanup()
    window.history.replaceState(null, '', '/unsubscribe#t=tok-2')
    replies = [split('personal'), split('personal')]
    open()
    expect(await screen.findByText('Stop emails about your money and your place?')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Stop emails about my money and place' })).toBeTruthy()
    expect(screen.getByText('With these off, look in the app now and then: a place offer runs out after two days.')).toBeTruthy()
  })

  // every sentence here is the server's own, from its `stillComes`, not typed by hand
  const BOTH_ON = { reminders: true, personal: true }
  const cases: Array<[string, 'all' | 'trip' | 'personal', { reminders: boolean; personal: boolean | null }, boolean, string, string]> = [
    ['an old link, which stops everything', 'all', { reminders: true, personal: true }, true, 'Stop all emails from Trips?', 'Done. No more emails from Trips.'],
    ['a reminder link', 'all', BOTH_ON, false, 'Stop all reminder emails?', 'Done. No more reminder emails.'],
    ['a reminder link when the other switch is off already', 'all', { reminders: true, personal: false }, false, 'Stop all emails from Trips?', 'Done. No more emails from Trips.'],
    ['one trip', 'trip', BOTH_ON, false, 'Stop reminder emails about Alps week?', 'Done. No more reminder emails about Alps week.'],
    ['one trip, with money and place off', 'trip', { reminders: true, personal: false }, false, 'Stop reminder emails about Alps week?', 'Done. No more reminder emails about Alps week.'],
    ['money and place', 'personal', BOTH_ON, false, 'Stop emails about your money and your place?', 'Done. No more emails about your money and your place.'],
    ['money and place, with reminders off', 'personal', { reminders: false, personal: true }, false, 'Stop all emails from Trips?', 'Done. No more emails from Trips.'],
  ]

  it.each(cases)('%s: says what still comes, before the button and after', async (_name, scope, now, everything, before, after) => {
    const sentence = stillComes(scope, now, everything)
    const answer = (state: string): Reply => ({ status: 200, body: { ok: true, state, scope, tripName: scope === 'trip' ? 'Alps week' : null, split: now.personal !== null, stillComes: sentence } })
    replies = [answer('confirm'), answer('confirm'), answer('stopped')]
    open()
    expect(await screen.findByText(before)).toBeTruthy()
    expect(screen.getByText(sentence)).toBeTruthy()
    // The button says the question again.
    const yes = before.startsWith('Stop all emails') ? 'Stop all emails' : before.startsWith('Stop all reminder') ? 'Stop reminder emails' : before.includes('Alps week') ? 'Stop reminders about Alps week' : 'Stop emails about my money and place'
    fireEvent.click(screen.getByRole('button', { name: yes }))
    expect(await screen.findByText(after)).toBeTruthy()
    expect(screen.getByText(sentence)).toBeTruthy()
  })

  it.each([
    [{ status: 400, body: { ok: false, state: 'invalid' } }, 'This link is not valid.'],
    [{ status: 503, body: { ok: false, state: 'unavailable' } }, 'This page is not switched on yet.'],
    [{ status: 500, body: { ok: false, state: 'error' } }, "Couldn't save that. Try again."],
    ['network' as const, "Couldn't save that. Try again."],
  ])('%j', async (r, title) => {
    replies = [r, r]
    open()
    expect(await screen.findByText(title)).toBeTruthy()
  })

  it('Try again after a failed stop repeats the stop', async () => {
    replies = [reply('confirm'), reply('confirm'), 'network', reply('stopped')]
    open()
    fireEvent.click(await screen.findByRole('button', { name: 'Stop reminders about Alps week' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(await screen.findByText(/^Done\./)).toBeTruthy()
    expect(calls.slice(-2).map((c) => c.body.action)).toEqual(['stop', 'stop'])
  })

  it('with no token it says the link is not valid and calls nothing', async () => {
    window.history.replaceState(null, '', '/unsubscribe')
    open()
    expect(screen.getByText('This link is not valid.')).toBeTruthy()
    await waitFor(() => expect(calls).toHaveLength(0))
  })
})
