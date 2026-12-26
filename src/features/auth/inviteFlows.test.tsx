// @vitest-environment happy-dom
// The invitation journeys end to end, for BOTH kinds of code (an organiser's trip link and a single-use admin code):
//   - someone with an account who is signed out: /join/:code -> Sign in -> back to /join/:code -> join;
//   - someone new: /signup?code= -> account -> emailed code -> verify -> one accept call, or the email link (AuthCallback).
// Real pages, real auth store and real accept code; only Supabase and the sign-up function are stood in for, by a small model of the server's rules.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { Route, Routes, useLocation } from 'react-router-dom'

vi.mock('../../lib/supabase', async () => (await import('../../test/supabaseMock')).supabaseModule())
vi.mock('../../lib/reportError', () => ({ reportError: vi.fn() }))
vi.mock('../../lib/queries', () => ({ useCurrentUserRow: () => ({ data: { first_name: 'Ada' } }) }))

import { supabaseMock, resetSupabaseMock } from '../../test/supabaseMock'
import { renderWithProviders } from '../../test/renderWithProviders'
import { __resetAuthStoreForTests } from '../../lib/auth/authStore'
import { AuthCallback } from '../../components/AuthCallback'
import { JoinTrip } from './JoinTrip'
import { Login } from './Login'
import { Signup } from './Signup'

type Kind = 'link' | 'personal'
const KINDS: Kind[] = ['link', 'personal']
const CODE = 'ABCD1234'
const EMAIL = 'new@example.com'
const USER = { id: 'u1', email: EMAIL, updated_at: '1' }

// ---- the stand-in server ----------------------------------------------------------------------------------------------
let server: {
  kind: Kind
  tripId: string | null
  /** Times the code was really used up / counted. */
  uses: number
  usedBy: string | null
  joined: boolean
  signedIn: typeof USER | null
  /** The next call to this function fails like a dropped connection (before or after the server did the work). */
  drop: { fn: string; after: boolean } | null
}
let emit: (event: string, session: unknown) => void = () => {}

const session = () => (server.signedIn ? { user: server.signedIn, access_token: 'tok' } : null)
function signInNow() {
  server.signedIn = USER
  emit('SIGNED_IN', session())
}

const refuse = (hint: string, message = hint) => ({ data: null, error: { message, code: 'P0001', hint }, status: 400 })
const ok = (data: unknown) => ({ data, error: null, status: 200 })

function run(fn: string) {
  if (fn === 'get_invitation_preview') {
    const usable = server.tripId && !server.usedBy
    return ok(usable ? [{ trip_name: 'Chamonix 2027', location: 'France', start_date: '2027-03-01', end_date: '2027-03-05', accent_seed: 'x', estimated_cost: null, cost_currency: null, confirmed_count: 2, organizer_first_name: 'Sam' }] : [])
  }
  if (fn === 'join_trip_via_link') {
    if (server.kind === 'personal') return refuse('not_a_link')
    if (!server.joined) {
      server.joined = true
      server.uses += 1
    }
    return ok({ trip_id: server.tripId, joined: true, already_member: false })
  }
  if (fn === 'redeem_invitation') {
    if (server.usedBy && server.usedBy !== USER.id) return refuse('invite_used', 'This invitation has already been used.')
    if (!server.usedBy) {
      server.usedBy = USER.id
      server.uses += 1
    }
    server.joined = !!server.tripId
    return ok({ invitation_id: 'i1', trip_id: server.tripId, replayed: false })
  }
  return ok(null)
}

const rpcNames = () => supabaseMock.rpc.mock.calls.map((c) => c[0] as string).filter((n) => !['get_invitation_preview', 'set_my_time_zone', 'get_my_profile'].includes(n))
/** The calls made by n goes at accepting: a link is one call; a personal code asks the link call (writes nothing) and then redeems. */
const accepts = (kind: Kind, n = 1) => Array.from({ length: n }, () => (kind === 'link' ? ['join_trip_via_link'] : ['join_trip_via_link', 'redeem_invitation'])).flat()
const spendingFn = (kind: Kind) => (kind === 'link' ? 'join_trip_via_link' : 'redeem_invitation')

beforeEach(() => {
  resetSupabaseMock()
  __resetAuthStoreForTests()
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => void storage.set(key, value),
    removeItem: (key: string) => void storage.delete(key),
  })
  sessionStorage.clear()
  server = { kind: 'link', tripId: 'trip-9', uses: 0, usedBy: null, joined: false, signedIn: null, drop: null }
  supabaseMock.rpc.mockImplementation(async (fn: string) => {
    const drop = server.drop?.fn === fn ? server.drop : null
    if (drop) {
      server.drop = null
      if (drop.after) run(fn)
      throw new TypeError('Failed to fetch')
    }
    return run(fn)
  })
  supabaseMock.from.mockImplementation(() => {
    const result = { data: null, error: null }
    const chain: Record<string, unknown> = { then: (done: (v: unknown) => unknown) => Promise.resolve(result).then(done) }
    for (const m of ['select', 'update', 'eq', 'limit']) chain[m] = () => chain
    chain.single = chain.maybeSingle = () => Promise.resolve(result)
    return chain
  })
  supabaseMock.auth.getSession.mockImplementation((async () => ({ data: { session: session() }, error: null })) as never)
  supabaseMock.auth.onAuthStateChange.mockImplementation(((cb: typeof emit) => {
    emit = cb
    return { data: { subscription: { unsubscribe: vi.fn() } } }
  }) as never)
  let otpSpent = false
  Object.assign(supabaseMock.auth, {
    signInWithPassword: vi.fn(async () => {
      signInNow()
      return { data: { user: USER, session: session() }, error: null }
    }),
    verifyOtp: vi.fn(async () => {
      if (otpSpent) return { data: { user: null, session: null }, error: { message: 'Token has expired or is invalid' } }
      otpSpent = true
      signInNow()
      return { data: { user: USER, session: session() }, error: null }
    }),
  })
  // The invite-signup function: the code is "used" once someone redeemed it (a link never is).
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    const body = JSON.parse(String(init?.body)) as { action: string }
    const base = { invitation_id: 'i1', trip_id: server.tripId }
    const reply = server.usedBy ? { status: 'error', code: 'used' } : body.action === 'check' ? { status: 'valid', ...base } : { status: 'verify', email_sent: true, ...base }
    return { json: async () => reply } as Response
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>
}
const app = (route: string) =>
  renderWithProviders(
    <>
      <AuthCallback />
      <Routes>
        <Route path="/join/:code" element={<JoinTrip />} />
        <Route path="/login" element={<Login />} />
        <Route path="/signup" element={<Signup />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </>,
    { route }
  )
const at = (path: string) => waitFor(() => expect(screen.getByTestId('where').textContent).toBe(path))
const click = async (name: string | RegExp) => fireEvent.click(await screen.findByRole('button', { name }))
const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label, { selector: 'input' }), { target: { value } })

// ---- (ii) someone with an account, signed out ---------------------------------------------------------------------------
describe.each(KINDS)('signed out, has an account (%s code)', (kind) => {
  beforeEach(() => {
    server.kind = kind
  })
  const signInFromInvite = async () => {
    app(`/join/${CODE.toLowerCase()}`)
    fireEvent.click(await screen.findByRole('link', { name: 'Sign in' }))
    await screen.findByText('Sign in to see the trip')
    type(/^Email/, EMAIL)
    type(/^Password/, 'pw-123456')
    await click('Sign in')
    // carried back to the invitation, now signed in
    return screen.findByRole('button', { name: /join this trip as ada/i })
  }

  it('comes back to the invitation and joins with the code used once', async () => {
    fireEvent.click(await signInFromInvite())
    await at('/trip-9')
    expect(rpcNames()).toEqual(accepts(kind))
    expect(server.uses).toBe(1)
  })

  it.each([false, true])('a dropped connection at the accept step (server had done it: %s), then retry', async (after) => {
    const join = await signInFromInvite()
    server.drop = { fn: spendingFn(kind), after }
    fireEvent.click(join)
    expect(await screen.findByText(/couldn't join/i)).toBeTruthy()
    expect(server.uses).toBe(after ? 1 : 0)
    await click(/join this trip/i)
    await at('/trip-9')
    expect(server.uses).toBe(1)
    expect(rpcNames()).toEqual(accepts(kind, 2))
  })
})

// ---- (i) someone with an account, already signed in ----------------------------------------------------------------------
describe.each(KINDS)('signed in, has an account (%s code)', (kind) => {
  beforeEach(() => {
    server.kind = kind
    server.signedIn = USER
  })

  it.each([`/join/${CODE}`, `/signup?code=${CODE.toLowerCase()}`])('opening %s offers one tap to join, not a sign-up', async (route) => {
    app(route)
    await click(/join this trip as ada/i)
    await at('/trip-9')
    expect(rpcNames()).toEqual(accepts(kind))
    expect(server.uses).toBe(1)
  })
})

// ---- (ii b) someone with an account, signed out, who takes the big "Join this trip" button ------------------------------
describe.each(KINDS)('signed out, has an account, starts at sign-up (%s code)', (kind) => {
  beforeEach(() => {
    server.kind = kind
  })
  const signInAndJoin = async () => {
    await screen.findByText('Sign in to see the trip')
    type(/^Email/, EMAIL)
    type(/^Password/, 'pw-123456')
    await click('Sign in')
    await click(/join this trip as ada/i)
    await at('/trip-9')
    expect(rpcNames()).toEqual(accepts(kind))
    expect(server.uses).toBe(1)
  }

  it('from the verify step (where no code ever arrives), "sign in instead" keeps the invitation', async () => {
    await signUpToVerifyStep()
    expect(screen.getByText(/your invitation is kept/i)).toBeTruthy()
    fireEvent.click(screen.getByRole('link', { name: 'sign in instead' }))
    await signInAndJoin()
  })

  it('the "Sign in" link under the details keeps it too', async () => {
    app(`/signup?code=${CODE}`)
    fireEvent.click(await screen.findByRole('link', { name: 'Sign in' }))
    await signInAndJoin()
  })
})

it('the login page sends someone without an account back to sign-up with the code', async () => {
  app(`/join/${CODE}`)
  fireEvent.click(await screen.findByRole('link', { name: 'Sign in' }))
  expect((await screen.findByRole('link', { name: 'Sign up with invitation code' })).getAttribute('href')).toBe(`/signup?code=${CODE}`)
})

it('someone signed in with a link that no longer works is offered their trips, not a sign-in', async () => {
  server.signedIn = USER
  server.tripId = null
  app(`/join/${CODE}`)
  expect(await screen.findByRole('button', { name: 'Go to my trips' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull()
})

// ---- (iii) someone new ----------------------------------------------------------------------------------------------------
async function signUpToVerifyStep() {
  app(`/signup?code=${CODE}`)
  await screen.findByRole('button', { name: 'Send my code' })
  type(/^Email/, EMAIL)
  type(/^First name/, 'Ann')
  type(/^Last name/, 'Lee')
  await click('Send my code')
  await screen.findByLabelText(/^6-digit code/)
  type(/^6-digit code/, '123456')
}
const verify = () => click('Verify and create my account')

describe.each(KINDS)('brand new, types the emailed code (%s code)', (kind) => {
  beforeEach(() => {
    server.kind = kind
  })

  it('one accept call uses the code, then into the trip', async () => {
    await signUpToVerifyStep()
    expect(rpcNames()).toEqual([]) // nothing is used before the address is proven
    await verify()
    await click('Continue')
    await at('/trip-9')
    expect(rpcNames()).toEqual(accepts(kind))
    expect(server.uses).toBe(1)
  })

  it.each([false, true])('a dropped connection at the accept step (server had done it: %s), then "Try again"', async (after) => {
    await signUpToVerifyStep()
    server.drop = { fn: spendingFn(kind), after }
    await verify()
    await click('Try again')
    await click('Continue')
    expect(server.uses).toBe(1)
    expect(rpcNames()).toEqual(accepts(kind, 2))
  })

  it.each([false, true])('tapping "Verify" again instead of "Try again" also finishes (server had done it: %s)', async (after) => {
    await signUpToVerifyStep()
    server.drop = { fn: spendingFn(kind), after }
    await verify()
    await screen.findByRole('button', { name: 'Try again' })
    await verify()
    await click('Continue')
    expect(server.uses).toBe(1)
  })
})

describe('brand new, the code email could not be sent', () => {
  const SENTENCE = 'We couldn’t send your code just now. Please try again in a few minutes.'

  it('says so and stays on the details, then goes on once it is sent', async () => {
    let sent = false
    const usual = vi.mocked(globalThis.fetch).getMockImplementation()!
    vi.mocked(globalThis.fetch).mockImplementation(async (url, init) =>
      !sent && JSON.parse(String(init?.body)).action === 'signup' ? ({ json: async () => ({ status: 'error', code: 'email_failed' }) } as Response) : usual(url, init),
    )
    app(`/signup?code=${CODE}`)
    await screen.findByLabelText(/^Email/, { selector: 'input' })
    type(/^Email/, EMAIL)
    type(/^First name/, 'Ada')
    type(/^Last name/, 'Lee')
    await click('Send my code')
    expect((await screen.findByRole('alert')).textContent).toContain(SENTENCE)
    expect(screen.queryByText('Check your email')).toBeNull()
    expect(localStorage.getItem('trips:pending-signup')).toBeNull()
    sent = true
    await click('Send my code')
    expect(await screen.findByText('Check your email')).toBeTruthy()
  })
})

describe('brand new, code tied to no trip', () => {
  it('lands on the dashboard with the code used once', async () => {
    server.kind = 'personal'
    server.tripId = null
    await signUpToVerifyStep()
    await verify()
    await click('Continue')
    await at('/')
    expect(rpcNames()).toEqual(accepts('personal'))
    expect(server.uses).toBe(1)
  })
})

describe.each(KINDS)('brand new, follows the email link instead (%s code)', (kind) => {
  beforeEach(() => {
    server.kind = kind
  })
  /** The sign-up page is left at the verify step; the link then opens the app already signed in. */
  const followLink = async () => {
    await signUpToVerifyStep()
    cleanup()
    __resetAuthStoreForTests()
    server.signedIn = USER
    app('/#type=signup&access_token=t')
  }

  it('one accept call uses the code', async () => {
    await followLink()
    await at('/')
    expect(rpcNames()).toEqual(accepts(kind))
    expect(server.uses).toBe(1)
    expect(localStorage.getItem('trips:pending-signup')).toBeNull()
  })

  it.each([false, true])('a dropped connection is not a silent dead end (server had done it: %s): the invitation page offers the join again', async (after) => {
    server.drop = { fn: spendingFn(kind), after }
    await followLink()
    // A committed personal code has no preview any more, but the person is on the trip.
    if (after && kind === 'personal') {
      expect(await screen.findByText(/isn't valid/)).toBeTruthy()
      expect(server.joined).toBe(true)
    } else {
      await click(/join this trip/i)
      await at('/trip-9')
    }
    expect(server.uses).toBe(1)
  })
})

it('none of these journeys uses the old two-step calls', () => {
  // Every journey above asserts the exact rpc names it made; this guards the source as well.
  const sources = import.meta.glob(['./**/*.{ts,tsx}', '../../components/AuthCallback.tsx', '!./**/*.test.{ts,tsx}'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>
  for (const src of Object.values(sources)) expect(src).not.toMatch(/['"](mark_invitation_used|assign_user_to_trip)['"]/)
})
