import { afterEach, describe, expect, it, vi } from 'vitest'
import { markUnsaved } from '../unfinishedWork'
import { classifyLoadFailure, friendlyError, friendlyMessage, looksTechnical, plainOrFriendly, type ErrorKind } from './friendlyError'
import { RequestTimeoutError } from './fetchTimeout'

// Shapes copied from what the app really receives: supabase-js PostgrestError ({message, details, hint, code}), fetch TypeErrors per browser,
// GoTrue AuthApiError, supabase-js FunctionsHttpError/FunctionsFetchError, and our edge functions' `{ success:false, error, message, code }`.
const pg = (code: string, message: string, hint = '', details = '') => ({ code, message, hint, details })
const named = (name: string, message: string, extra: Record<string, unknown> = {}) => Object.assign(new Error(message), { name }, extra)

const table: Array<[string, unknown, ErrorKind, RegExp]> = [
  ['Chrome offline', new TypeError('Failed to fetch'), 'offline', /couldn't reach the server/i],
  ['Safari offline', new TypeError('Load failed'), 'offline', /couldn't reach the server/i],
  ['Firefox offline', new TypeError('NetworkError when attempting to fetch resource.'), 'offline', /couldn't reach the server/i],
  ['edge fetch error', named('FunctionsFetchError', 'Failed to send a request to the Edge Function'), 'offline', /couldn't reach the server/i],
  ['our timeout', new RequestTimeoutError('https://x.supabase.co/rest/v1/trips', 20_000), 'timeout', /still on this screen/i],
  ['browser abort', named('AbortError', 'The operation was aborted.'), 'timeout', /try again/i],
  ['statement timeout', pg('57014', 'canceling statement due to statement timeout'), 'timeout', /too long/i],
  ['jwt expired (PostgREST)', pg('PGRST301', 'JWT expired'), 'session', /sign-in has run out/i],
  ['401 status', { status: 401, message: 'Invalid JWT' }, 'session', /kept on this screen/i],
  ['gotrue no session', named('AuthSessionMissingError', 'Auth session missing!', { status: 400 }), 'session', /sign in again/i],
  ['rls insert', pg('42501', 'new row violates row-level security policy for table "expenses"'), 'forbidden', /permission/i],
  ['rls text only', new Error('permission denied for table trips'), 'forbidden', /permission/i],
  ['403', { status: 403, message: 'Forbidden' }, 'forbidden', /permission/i],
  ['no rows (single)', pg('PGRST116', 'JSON object requested, multiple (or no) rows returned', 'Results contain 0 rows'), 'not_found', /couldn't find that/i],
  ['404', { status: 404, message: 'Not found' }, 'not_found', /couldn't find that/i],
  ['unique', pg('23505', 'duplicate key value violates unique constraint "trip_participants_pkey"'), 'conflict', /already exists/i],
  ['foreign key', pg('23503', 'insert or update on table "x" violates foreign key constraint "y"'), 'conflict', /changed/i],
  ['check', pg('23514', 'new row for relation "expenses" violates check constraint "amount_pos"'), 'invalid', /isn't valid/i],
  ['not null', pg('23502', 'null value in column "title" violates not-null constraint'), 'invalid', /isn't valid/i],
  ['invalid input', pg('22P02', 'invalid input syntax for type uuid: "abc"'), 'invalid', /isn't valid/i],
  ['serialization', pg('40001', 'could not serialize access due to concurrent update'), 'conflict', /same moment/i],
  ['frozen (hint)', pg('P0001', 'Balances are frozen', 'frozen'), 'refused', /frozen while people settle up/i],
  ['reload (hint)', pg('P0001', 'old client', 'reload'), 'refused', /out of date/i],
  ['stale (hint)', pg('P0001', 'This expense was changed by someone else', 'stale'), 'conflict', /someone else changed/i],
  ['payer_locked (hint)', pg('P0001', 'x', 'payer_locked'), 'refused', /only the person who paid/i],
  ['not_member (hint)', pg('P0001', 'x', 'not_member'), 'forbidden', /not on this trip/i],
  ['splits (hint)', pg('P0001', 'x', 'splits_dont_add_up'), 'invalid', /don't add up/i],
  ['plain P0001 raise', pg('P0001', 'You can only remove someone who has paid nothing.'), 'refused', /only remove someone/i],
  ['rate limited edge', { status: 429, message: 'Rate limit exceeded. Try again later.' }, 'rate_limited', /rate limit exceeded/i],
  ['rate limited coded', { status: 429, body: { success: false, error: 'x', message: "You've reached your daily scan limit. Try again tomorrow.", code: 'rate_limited' }, message: 'Edge Function returned a non-2xx status code' }, 'rate_limited', /daily scan limit/i],
  ['busy coded', { status: 503, code: 'busy', message: 'The scanner is busy right now. Please try again in a minute.' }, 'busy', /scanner is busy/i],
  ['edge 500', named('FunctionsHttpError', 'Edge Function returned a non-2xx status code', { context: { status: 500 } }), 'server', /it's our side, not you/i],
  ['relay error', named('FunctionsRelayError', 'Relay Error invoking the Edge Function'), 'server', /it's our side, not you/i],
  ['postgrest schema cache', pg('PGRST002', 'Could not query the database for the schema cache. Retrying.'), 'server', /it's our side, not you/i],
  ['502', { status: 502, message: 'Bad gateway' }, 'server', /it's our side, not you/i],
  ['edge plain message', { status: 422, body: { success: false, error: "We couldn't read this receipt. Try a clearer, flatter photo." }, message: 'Edge Function returned a non-2xx status code' }, 'unknown', /clearer, flatter photo/i],
  ['js bug', new TypeError("Cannot read properties of undefined (reading 'map')"), 'unknown', /couldn't do that/i],
  ['unexpected json', new SyntaxError('Unexpected token < in JSON at position 0'), 'unknown', /couldn't do that/i],
  ['plain string', 'Enter an amount first.', 'unknown', /enter an amount first/i],
  ['empty', undefined, 'unknown', /couldn't do that/i],
  ['object with nothing', {}, 'unknown', /couldn't do that/i],
]

describe('friendlyError', () => {
  it.each(table)('%s', (_name, err, kind, words) => {
    const f = friendlyError(err)
    expect(f.kind).toBe(kind)
    expect(f.message).toMatch(words)
    // Whatever the kind, what a person reads is never technical.
    expect(looksTechnical(f.message)).toBe(false)
    expect(f.message).not.toMatch(/PGRST|SQLSTATE|JWT|TypeError|undefined|fetch|Edge Function|relation|constraint/i)
    // The raw detail is kept for the log.
    expect(typeof f.technical).toBe('string')
    if (err instanceof Error && err.message) expect(f.technical).toContain(err.message)
  })

  it('offers retry only where trying again can help', () => {
    expect(friendlyError(new TypeError('Failed to fetch')).retryable).toBe(true)
    expect(friendlyError(pg('42501', 'permission denied')).retryable).toBe(false)
    expect(friendlyError({ status: 500, message: 'x' }).retryable).toBe(true)
  })

  describe('while the browser says it is offline', () => {
    afterEach(() => vi.unstubAllGlobals())
    it('says so plainly', () => {
      vi.stubGlobal('navigator', { onLine: false })
      expect(friendlyError(new TypeError('Failed to fetch')).message).toMatch(/you're offline/i)
      expect(friendlyError('anything technical: PGRST000').kind).toBe('offline')
    })
    it('does not blame the connection for a plain validation sentence', () => {
      vi.stubGlobal('navigator', { onLine: false })
      expect(friendlyError('Enter an amount first.').kind).toBe('unknown')
    })
  })

  it('friendlyMessage and plainOrFriendly', () => {
    expect(friendlyMessage(new TypeError('Failed to fetch'))).toMatch(/connection/i)
    expect(plainOrFriendly('Enter an amount first.')).toBe('Enter an amount first.')
    expect(plainOrFriendly('duplicate key value violates unique constraint "x"')).toMatch(/already exists/i)
    expect(plainOrFriendly('')).toBeUndefined()
  })
})

describe('looksTechnical', () => {
  it.each([
    'Failed to fetch', 'JWT expired', 'new row violates row-level security policy', 'TypeError: x is not a function', '{"code":"x"}',
    'Edge Function returned a non-2xx status code', 'PGRST116', 'x'.repeat(300), 'Auth session missing!',
  ])('flags %s', (t) => expect(looksTechnical(t)).toBe(true))
  it.each(['Enter an amount first.', 'Balances are frozen while people settle up.', 'Sorry: that did not work.', "We couldn't read this receipt."])('keeps %s', (t) =>
    expect(looksTechnical(t)).toBe(false),
  )
})

describe('classifyLoadFailure: four different reasons, four different screens', () => {
  it('no data and no error: not found (the database hides trips you may not see, so it says both)', () => {
    const v = classifyLoadFailure(null)
    expect(v).toMatchObject({ kind: 'not_found', canRetry: false })
    expect(v.description).toMatch(/deleted|invite/i)
  })
  it('offline and slow: retry', () => {
    expect(classifyLoadFailure(new TypeError('Failed to fetch'))).toMatchObject({ kind: 'offline', canRetry: true })
    expect(classifyLoadFailure(new RequestTimeoutError('/x', 20000))).toMatchObject({ kind: 'offline', canRetry: true })
  })
  it('refused: no access, no retry', () => {
    expect(classifyLoadFailure(pg('42501', 'permission denied'))).toMatchObject({ kind: 'no_access', canRetry: false })
  })
  it('our side: retry', () => {
    expect(classifyLoadFailure({ status: 500, message: 'x' })).toMatchObject({ kind: 'server', canRetry: true })
    expect(classifyLoadFailure(new Error("Cannot read properties of undefined"))).toMatchObject({ kind: 'server', canRetry: true })
  })
  it('signed out', () => {
    expect(classifyLoadFailure(pg('PGRST301', 'JWT expired')).kind).toBe('session')
  })
  it('uses the subject in the words', () => {
    expect(classifyLoadFailure(null, 'receipt').title).toMatch(/this receipt/)
  })
})

describe('a refusal our database words itself', () => {
  it.each([
    ['23514', 'last_organiser', 'A trip needs at least one organiser. Make someone else an organiser first.'],
    ['42501', 'removed', 'An organiser took you off this trip. Ask them to add you back.'],
    ['22023', 'used_up', 'This invite link has been used by as many people as it allows. Ask an organiser for a new one.'],
    ['22023', 'not_member', 'That person is not on this trip.'],
  ])('keeps the sentence (%s %s)', (code, hint, message) => {
    expect(friendlyError({ code, hint, message }).message).toBe(message)
  })

  it('ends it with a full stop and spells organiser the British way', () => {
    expect(friendlyError({ code: '42501', hint: 'not_organizer', message: 'Only trip organizers and admins can do this' }).message).toBe('Only trip organisers and admins can do this.')
  })

  it('does not show a field name', () => {
    expect(friendlyError({ code: '22023', hint: 'bad_trip', message: 'That trip has a field this version cannot save (cover_url).' }).message).toBe(
      "Some of what you entered isn't valid. Check it, then try again.",
    )
  })

  it('leaves a Postgres hint (a sentence, not a token) to the usual rules', () => {
    expect(friendlyError({ code: '42501', hint: 'Grant the required privileges.', message: 'Nope' }).kind).toBe('forbidden')
  })
})

describe('with something typed on screen, nothing says to reload', () => {
  it('keeps the person where they are', () => {
    const release = markUnsaved()
    vi.stubGlobal('document', {})
    try {
      expect(friendlyMessage(new Error('PGRST999 something'))).toBe("Couldn't do that. Try again. What you typed is still here.")
      for (const hint of ['stale', 'stale_ledger', 'expense_exists', 'confirmed', 'duplicate_payments', 'invalid_option']) {
        expect(friendlyMessage({ hint, message: 'x' })).not.toMatch(/reload/i)
      }
    } finally {
      release()
      vi.unstubAllGlobals()
    }
    expect(friendlyMessage(new Error('PGRST999 something'))).toMatch(/reload the page/)
  })
})

describe('review 141: our side', () => {
  const OURS = "That didn't work, and it's our side, not you. Try again in a minute."
  it('words a server failure as ours (M153)', () => expect(friendlyMessage({ status: 500, message: 'boom' })).toBe(OURS))
  it.each(['internal error', 'Internal Error', 'INTERNAL ERROR', 'internal server error', new Error('internal error'), { success: false, error: 'internal error' }])('treats a bare %s as our side', (e) => {
    expect(friendlyError(e)).toMatchObject({ kind: 'server', message: OURS, retryable: true })
  })
  it('keeps a sentence that only mentions one', () => expect(friendlyMessage('There was an internal error in the villa booking.')).toBe('There was an internal error in the villa booking.'))
  it('words holds_code in the app, whatever the database says (E1)', () => {
    expect(friendlyMessage({ code: 'P0001', hint: 'holds_code', message: 'That message has a saved code or number in it. Take it out: people who are going can see it on Today.' })).toBe(
      "This has a door code or booking number in it, so it can't go in an email. Take it out and try again. People who are going can see it in the app.",
    )
  })
})
