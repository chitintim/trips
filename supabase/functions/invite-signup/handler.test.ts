import { assertEquals } from 'jsr:@std/assert@1'
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2'
import { handle } from './handler.ts'
import { RATE } from './logic.ts'

const ORIGIN = 'https://trips.fontem.ai'
const NOW = new Date('2026-12-22T10:00:00Z')

interface Mock {
  invitation?: Record<string, unknown> | null
  rateAllow?: (key: string, args: { p_limit: number; p_window_seconds: number }) => boolean
  rateError?: boolean
  locked?: boolean
  createError?: { code?: string; message?: string; status?: number } | null
  resendError?: { code?: string; message?: string; status?: number } | null
  /** What the mail call does when it does not simply answer. */
  mail?: 'hangs' | 'throws'
  existingUserId?: string | null
  existingConfirmed?: boolean
  appMetadata?: Record<string, unknown>
}

function setup(m: Mock, background?: (work: Promise<unknown>) => void, mailTiming: { floorMs?: number; timeoutMs?: number } = {}) {
  const mail = <T>(answer: T): Promise<T> => m.mail === 'hangs' ? new Promise<T>(() => {}) : m.mail === 'throws' ? Promise.reject(new Error('x')) : Promise.resolve(answer)
  const calls = { updates: [] as Array<[string, Record<string, unknown>]>, rpc: [] as Array<[string, Record<string, unknown>]>, create: [] as Array<Record<string, unknown>>, resend: [] as Array<Record<string, unknown>>, otp: [] as Array<Record<string, unknown>>, rateKeys: [] as string[] }
  const admin = {
    rpc(fn: string, args: Record<string, unknown>) {
      calls.rpc.push([fn, args])
      if (fn === 'payment_confirm_rate_hit') {
        calls.rateKeys.push(args.p_key as string)
        return Promise.resolve(m.rateError ? { data: null, error: { code: 'x' } } : { data: (m.rateAllow ?? (() => true))(args.p_key as string, args as { p_limit: number; p_window_seconds: number }), error: null })
      }
      if (fn === 'invitation_code_locked_out') return Promise.resolve({ data: m.locked ?? false, error: null })
      return Promise.resolve({ data: null, error: null })
    },
    from(table: string) {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: () => Promise.resolve(
              table === 'invitations' ? { data: m.invitation ?? null, error: null } : { data: m.existingUserId ? { id: m.existingUserId } : null, error: null },
            ),
          }),
        }),
      }
    },
    auth: {
      admin: {
        createUser(a: Record<string, unknown>) { calls.create.push(a); return Promise.resolve({ data: {}, error: m.createError ?? null }) },
        updateUserById(id: string, a: Record<string, unknown>) { calls.updates.push([id, a]); return Promise.resolve({ error: null }) },
        getUserById() { return Promise.resolve({ data: { user: { email_confirmed_at: m.existingConfirmed ? '2026-01-01' : null, app_metadata: m.appMetadata } }, error: null }) },
      },
      resend(a: Record<string, unknown>) { calls.resend.push(a); return mail({ error: m.resendError ?? null }) },
      signInWithOtp(a: Record<string, unknown>) { calls.otp.push(a); return mail({ data: {}, error: m.resendError ?? null }) },
    },
  } as unknown as SupabaseClient
  return { calls, run: (body: unknown, init: RequestInit = {}) => handle(new Request('https://x/functions/v1/invite-signup', { method: 'POST', headers: { Origin: ORIGIN, 'content-type': 'application/json', 'x-real-ip': '1.2.3.4' }, body: JSON.stringify(body), ...init }), { admin, origins: [ORIGIN], now: () => NOW, background, mailFloorMs: mailTiming.floorMs ?? 0, mailTimeoutMs: mailTiming.timeoutMs }) }
}

const INV = { id: 'i1', trip_id: 't1', max_uses: null, current_uses: 0, used_by: null, expires_at: '2026-12-30T00:00:00Z', status: 'active' }
const SIGNUP = { action: 'signup', code: 'abcd1234', email: 'New@Example.com', first_name: 'Ann', last_name: 'Lee', avatar_data: { type: 'icon' } }

Deno.test('wrong or missing origin gets nothing', async () => {
  const { run, calls } = setup({ invitation: INV })
  assertEquals((await run(SIGNUP, { headers: { 'content-type': 'application/json' } })).status, 403)
  assertEquals((await run(SIGNUP, { headers: { Origin: 'https://evil.example' } })).status, 403)
  assertEquals(calls.create.length, 0)
})

Deno.test('preflight and non-POST', async () => {
  const { run } = setup({})
  assertEquals((await run(null, { method: 'OPTIONS', body: undefined })).status, 204)
  assertEquals((await run(null, { method: 'GET', body: undefined })).status, 405)
})

Deno.test('check: valid code returns ids and creates nothing', async () => {
  const { run, calls } = setup({ invitation: INV })
  const res = await run({ action: 'check', code: 'abcd1234' })
  assertEquals(await res.json(), { status: 'valid', invitation_id: 'i1', trip_id: 't1' })
  assertEquals(calls.create.length, 0)
})

Deno.test('check: every problem has its own code, only unknown codes are logged as guesses', async () => {
  const cases: Array<[Mock, string, boolean]> = [
    [{ invitation: null }, 'invalid_code', true],
    [{ invitation: { ...INV, used_by: 'u', current_uses: 1 } }, 'used', false],
    [{ invitation: { ...INV, expires_at: '2026-12-01T00:00:00Z' } }, 'expired', false],
    [{ invitation: { ...INV, max_uses: 5, revoked_at: '2026-12-20T00:00:00Z' } }, 'revoked', false],
    [{ invitation: INV, locked: true }, 'invalid_code', false],
  ]
  for (const [m, code, logged] of cases) {
    const { run, calls } = setup(m)
    const body = await (await run({ action: 'check', code: 'abcd1234' })).json()
    assertEquals(body, { status: 'error', code })
    assertEquals(calls.rpc.some(([f]) => f === 'log_invitation_probe'), logged)
  }
})

Deno.test('multi-use link with room is valid for a second person', async () => {
  const { run } = setup({ invitation: { ...INV, max_uses: 10, current_uses: 4, used_by: 'someone' } })
  assertEquals((await (await run({ action: 'check', code: 'abcd1234' })).json()).status, 'valid')
})

Deno.test('signup: creates an unconfirmed, passwordless user with metadata, then sends the code', async () => {
  const { run, calls } = setup({ invitation: INV })
  const res = await run(SIGNUP)
  assertEquals(await res.json(), { status: 'verify', email_sent: true, invitation_id: 'i1', trip_id: 't1' })
  assertEquals(calls.create.length, 1)
  const c = calls.create[0]
  assertEquals(c.email, 'new@example.com')
  assertEquals(c.email_confirm, false)
  assertEquals('password' in c, false)
  assertEquals(c.user_metadata, { first_name: 'Ann', last_name: 'Lee', full_name: 'Ann Lee', avatar_data: { type: 'icon' } })
  assertEquals(calls.resend, [{ type: 'signup', email: 'new@example.com' }])
})

// 143 item 17: they were told to check their email and none came. The ordinary sign-in code goes out instead; the answer says nothing different.
Deno.test('signup: existing CONFIRMED address answers like a new one and is sent the ordinary sign-in code', async () => {
  const { run, calls } = setup({ invitation: INV, createError: { code: 'email_exists' }, existingUserId: 'u9', existingConfirmed: true })
  assertEquals(await (await run(SIGNUP)).json(), { status: 'verify', email_sent: true, invitation_id: 'i1', trip_id: 't1' })
  assertEquals(calls.otp, [{ email: 'new@example.com', options: { shouldCreateUser: false } }])
  assertEquals([calls.resend.length, calls.updates.length], [0, 0], 'their password is not touched')
})

const KINDS: Array<[string, Mock]> = [
  ['a new address', { invitation: INV }],
  ['an account never confirmed', { invitation: INV, createError: { code: 'email_exists' }, existingUserId: 'u9', existingConfirmed: false }],
  ['a confirmed account', { invitation: INV, createError: { code: 'email_exists' }, existingUserId: 'u9', existingConfirmed: true }],
]

/** What each of the three kinds of address is answered when the mail call goes as `mail` says. */
async function answersFor(mail: Partial<Mock>, mailTiming: { floorMs?: number; timeoutMs?: number } = {}) {
  const answers: Array<[number, string, string[][]]> = []
  for (const [kind, m] of KINDS) {
    const later: Promise<unknown>[] = []
    const { run, calls } = setup({ ...m, ...mail }, (work) => later.push(work), mailTiming)
    const res = await run(SIGNUP)
    answers.push([res.status, await res.text(), [...res.headers.entries()]])
    assertEquals(calls.resend.length + calls.otp.length, 1, `${kind}: one email is asked for`)
    assertEquals(later.length, 1, `${kind}: a send that outlasts the answer is kept running`)
  }
  assertEquals(answers[1], answers[0], 'the answer does not say whether the address has an account')
  assertEquals(answers[2], answers[0], 'the answer does not say whether the address has an account')
  return { status: answers[0][0], body: JSON.parse(answers[0][1]) }
}

const SENT = { status: 'verify', email_sent: true, invitation_id: 'i1', trip_id: 't1' }
const NOT_SENT = { status: 'error', code: 'email_failed' }

Deno.test('mail taken: a code is said to be on its way, alike for every kind of address', async () => {
  assertEquals(await answersFor({}), { status: 200, body: SENT })
})

Deno.test('mail refused: the answer says it was not sent, alike for every kind of address', async () => {
  assertEquals(await answersFor({ resendError: { code: 'unexpected_failure', status: 500, message: 'Error sending magic link email' } }), { status: 503, body: NOT_SENT })
  assertEquals(await answersFor({ mail: 'throws' }), { status: 503, body: NOT_SENT })
})

Deno.test('mail over the project’s hourly limit: not sent, alike for every kind of address', async () => {
  assertEquals(await answersFor({ resendError: { code: 'over_email_send_rate_limit', status: 429, message: 'email rate limit exceeded' } }), { status: 503, body: NOT_SENT })
})

// Auth sends one address one email a minute. That refusal means a code went out moments ago, and only an address that was already written to can get it.
Deno.test('mail refused because one has just gone to this address: the code is on its way', async () => {
  assertEquals(await answersFor({ resendError: { code: 'over_email_send_rate_limit', status: 429, message: 'For security purposes, you can only request this after 42 seconds.' } }), { status: 200, body: SENT })
})

Deno.test('mail that never answers: not sent, after the time allowed, alike for every kind of address', async () => {
  assertEquals(await answersFor({ mail: 'hangs' }, { timeoutMs: 20 }), { status: 503, body: NOT_SENT })
})

Deno.test('the answer is held to one length, so how long the mail took says nothing about the address', async () => {
  for (const [kind, m] of KINDS) {
    for (const mail of [{}, { resendError: { code: 'unexpected_failure' } }]) {
      const { run } = setup({ ...m, ...mail }, undefined, { floorMs: 60 })
      const start = performance.now()
      await (await run(SIGNUP)).text()
      assertEquals(performance.now() - start >= 59, true, kind)
    }
  }
})

Deno.test('a failed send is logged without the address or a code', async () => {
  const lines: string[] = []
  const real = console.error
  console.error = (...parts: unknown[]) => void lines.push(parts.join(' '))
  try {
    for (const [, m] of KINDS) await setup({ ...m, resendError: { code: 'unexpected_failure', message: 'could not mail new@example.com' } }).run(SIGNUP)
    await setup({ invitation: INV, mail: 'hangs' }, undefined, { timeoutMs: 5 }).run(SIGNUP)
  } finally {
    console.error = real
  }
  assertEquals(lines.length, 4)
  assertEquals(lines.some((l) => /example\.com|abcd1234/i.test(l)), false)
})

Deno.test('signup: existing UNCONFIRMED address gets a fresh code, same answer', async () => {
  const { run, calls } = setup({ invitation: INV, createError: { code: 'email_exists' }, existingUserId: 'u9', existingConfirmed: false })
  assertEquals((await (await run(SIGNUP)).json()).status, 'verify')
  assertEquals(calls.resend.length, 1)
  // Whatever password was set on the unconfirmed account is replaced before its owner confirms it.
  assertEquals(calls.updates.length, 1)
  assertEquals([calls.updates[0][0], typeof calls.updates[0][1].password, Object.keys(calls.updates[0][1])], ['u9', 'string', ['password']])
})

// Behaviour review 159 S1: the page's mark says afterwards whether the account was already somebody's when the sign-up began.
const FLOW = '0123456789abcdef0123456789abcdef'

Deno.test('a sign-up mark is written on a new account and on one never confirmed, and never on a confirmed one', async () => {
  const fresh = setup({ invitation: INV })
  await fresh.run({ ...SIGNUP, flow: FLOW })
  assertEquals(fresh.calls.create[0].app_metadata, { signup_flows: [FLOW] })
  assertEquals(fresh.calls.updates.length, 0)

  const unconfirmed = setup({ invitation: INV, createError: { code: 'email_exists' }, existingUserId: 'u9', existingConfirmed: false, appMetadata: { signup_flows: ['an-earlier-sign-up-00'] } })
  await unconfirmed.run({ ...SIGNUP, flow: FLOW })
  assertEquals(unconfirmed.calls.updates[0][1].app_metadata, { signup_flows: ['an-earlier-sign-up-00', FLOW] })

  const confirmed = setup({ invitation: INV, createError: { code: 'email_exists' }, existingUserId: 'u9', existingConfirmed: true })
  await confirmed.run({ ...SIGNUP, flow: FLOW })
  assertEquals(confirmed.calls.updates, [], 'nothing at all is written on somebody’s account')
})

Deno.test('with a mark the answer is still one for every address; a mark that is not one is ignored', async () => {
  const answers: string[] = []
  for (const m of [{ invitation: INV }, { invitation: INV, createError: { code: 'email_exists' }, existingUserId: 'u9', existingConfirmed: false }, { invitation: INV, createError: { code: 'email_exists' }, existingUserId: 'u9', existingConfirmed: true }]) {
    answers.push(await (await setup(m).run({ ...SIGNUP, flow: FLOW })).text())
  }
  assertEquals(new Set(answers).size, 1)
  assertEquals(JSON.parse(answers[0]).flow_recorded, true)
  for (const flow of ['short', 'x'.repeat(65), 'has spaces in it here', 42, null]) {
    const bad = setup({ invitation: INV })
    assertEquals((await (await bad.run({ ...SIGNUP, flow })).json()).flow_recorded, undefined)
    assertEquals('app_metadata' in bad.calls.create[0], false)
  }
})

Deno.test('signup: bad address, bad names, unknown createUser failure', async () => {
  assertEquals(await (await setup({ invitation: INV }).run({ ...SIGNUP, email: 'nope' })).json(), { status: 'error', code: 'bad_email' })
  assertEquals(await (await setup({ invitation: INV }).run({ ...SIGNUP, first_name: '' })).json(), { status: 'error', code: 'bad_details' })
  assertEquals(await (await setup({ invitation: INV, createError: { code: 'email_address_invalid' } }).run(SIGNUP)).json(), { status: 'error', code: 'bad_email' })
  const res = await setup({ invitation: INV, createError: { code: 'unexpected_failure' } }).run(SIGNUP)
  assertEquals(res.status, 503)
})

Deno.test('signup is refused (and creates nothing) for a bad code', async () => {
  const { run, calls } = setup({ invitation: { ...INV, used_by: 'u', current_uses: 1 } })
  assertEquals((await (await run(SIGNUP)).json()).code, 'used')
  assertEquals(calls.create.length, 0)
  assertEquals(calls.rateKeys.length, 1, 'the address allowance is not spent on a code that does not work')
})

Deno.test('rate limits: per ip, per email; hashed keys; fail closed', async () => {
  const { run, calls } = setup({ invitation: INV })
  await run(SIGNUP)
  assertEquals(calls.rateKeys.length, 2)
  assertEquals(calls.rateKeys.every((k) => /^[0-9a-f]{64}$/.test(k)), true)

  for (const nth of [0, 1]) {
    let i = 0
    const m = setup({ invitation: INV, rateAllow: () => i++ !== nth })
    const res = await m.run(SIGNUP)
    assertEquals(res.status, 429)
    assertEquals((await res.json()).code, 'too_many')
    assertEquals(m.calls.create.length, 0)
  }
  const broken = setup({ invitation: INV, rateError: true })
  assertEquals((await broken.run(SIGNUP)).status, 503)
  assertEquals(broken.calls.create.length, 0)
})

Deno.test('one address is sent at most 5 emails an hour; the other limits are as they were', async () => {
  const used = new Map<string, number>()
  const limits = new Map<string, number[]>()
  const m = setup({ invitation: INV, rateAllow: (key, args) => { used.set(key, (used.get(key) ?? 0) + 1); limits.set(key, [args.p_limit, args.p_window_seconds]); return used.get(key)! <= args.p_limit } })
  // a different network each time, so only the address's own allowance counts
  const answers: number[] = []
  for (let i = 0; i < 6; i++) answers.push((await m.run(SIGNUP, { headers: { Origin: ORIGIN, 'content-type': 'application/json', 'cf-connecting-ip': `203.0.113.${i}` } })).status)
  assertEquals(answers, [200, 200, 200, 200, 200, 429])
  assertEquals(RATE, { ipCheck: { limit: 30, windowSeconds: 600 }, ipSignup: { limit: 8, windowSeconds: 600 }, email: { limit: 5, windowSeconds: 3600 } })
})

Deno.test('check uses only the ip counter', async () => {
  const { run, calls } = setup({ invitation: INV })
  await run({ action: 'check', code: 'abcd1234' })
  assertEquals(calls.rateKeys.length, 1)
})

Deno.test('a stranger who has a real code cannot lock the invitee out of it', async () => {
  // a counter that really counts: each hashed key has its own allowance, at the limit the function asks for
  const used = new Map<string, number>()
  const m = setup({ invitation: INV, rateAllow: (key) => { used.set(key, (used.get(key) ?? 0) + 1); return used.get(key)! <= 30 } })
  const from = (ip: string) => ({ headers: { Origin: ORIGIN, 'content-type': 'application/json', 'cf-connecting-ip': ip } })
  const check = { action: 'check', code: 'abcd1234' }
  // three addresses hammer the code well past any per-code allowance
  for (const ip of ['203.0.113.1', '203.0.113.2', '203.0.113.3']) for (let i = 0; i < 40; i++) await m.run(check, from(ip))
  assertEquals((await (await m.run(check, from('203.0.113.1'))).json()).code, 'too_many', 'their own address is limited')
  assertEquals((await (await m.run(check, from('198.51.100.7'))).json()).status, 'valid')
  assertEquals((await (await m.run(SIGNUP, from('198.51.100.7'))).json()).status, 'verify')
})

Deno.test('an organiser link (multi_use = true) is accepted for check and sign-up, however many have used it, and nothing uses it up here', async () => {
  const link = { ...INV, multi_use: true, max_uses: null, current_uses: 4 }
  for (const body of [{ action: 'check', code: 'abcd1234' }, SIGNUP]) {
    const { run, calls } = setup({ invitation: link })
    const reply = await (await run(body)).json()
    assertEquals(reply.status, body.action === 'check' ? 'valid' : 'verify')
    assertEquals(reply.trip_id, 't1')
    assertEquals(calls.rpc.some(([f]) => f === 'join_trip_via_link' || f === 'redeem_invitation'), false)
  }
})

Deno.test('a code tied to no trip signs up with trip_id null', async () => {
  const { run } = setup({ invitation: { ...INV, trip_id: null } })
  assertEquals((await (await run(SIGNUP)).json()).trip_id, null)
})
