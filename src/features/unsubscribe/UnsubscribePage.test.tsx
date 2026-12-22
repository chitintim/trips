// @vitest-environment happy-dom
import { StrictMode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UnsubscribePage } from './UnsubscribePage'
import { UNSUBSCRIBE_TOKEN_KEY } from './unsubscribeToken'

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

    fireEvent.click(screen.getByRole('button', { name: 'Stop these emails' }))
    expect(await screen.findByText('Done. No more reminder emails about Alps week.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Turn them back on' }))
    expect(await screen.findByText('Reminder emails about Alps week are on again.')).toBeTruthy()
    expect(calls.map((c) => c.body.action).filter((a) => a !== 'check')).toEqual(['stop', 'resume'])
  })

  it('words the everything scope', async () => {
    replies = [reply('confirm', 'all', null), reply('confirm', 'all', null)]
    open()
    expect(await screen.findByText('Stop all reminder emails?')).toBeTruthy()
    expect(screen.getByText('You will get no more reminder emails from any trip.')).toBeTruthy()
  })

  it.each([
    [{ status: 400, body: { ok: false, state: 'invalid' } }, 'This link is not valid.'],
    [{ status: 503, body: { ok: false, state: 'unavailable' } }, 'This page is not switched on yet.'],
    [{ status: 500, body: { ok: false, state: 'error' } }, 'We could not save that. Please try again.'],
    ['network' as const, 'We could not save that. Please try again.'],
  ])('%j', async (r, title) => {
    replies = [r, r]
    open()
    expect(await screen.findByText(title)).toBeTruthy()
  })

  it('Try again after a failed stop repeats the stop', async () => {
    replies = [reply('confirm'), reply('confirm'), 'network', reply('stopped')]
    open()
    fireEvent.click(await screen.findByRole('button', { name: 'Stop these emails' }))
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
