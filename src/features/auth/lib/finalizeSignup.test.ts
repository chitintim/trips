import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  finalizeSignup,
  reconcilePendingSignup,
  storePendingSignup,
  readPendingSignup,
  clearPendingSignup,
  profileUpdateFromPending,
  FinalizeClient,
  PendingSignupPayload,
} from './finalizeSignup'
import { InvitationRefused } from './acceptInvitation'

// Every test injects its own client and accept call; the real supabase client is never used.
vi.mock('../../../lib/supabase', () => ({ supabase: {} }))
vi.mock('../../../lib/reportError', () => ({ reportError: vi.fn() }))

// vitest runs in the node environment, which has no localStorage: back the pending-signup helpers with an in-memory stub.
const storage = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => void storage.set(key, value),
  removeItem: (key: string) => void storage.delete(key),
  clear: () => storage.clear(),
})

interface FakeClientOptions {
  updateError?: { message: string } | null
  existingFullName?: string | null
}

function makeClient(options: FakeClientOptions = {}) {
  const updates: Record<string, unknown>[] = []
  const client: FinalizeClient = {
    from: () => ({
      update: (values: Record<string, unknown>) => ({
        eq: () => {
          updates.push(values)
          return Promise.resolve({ error: options.updateError ?? null })
        },
      }),
      select: () => ({
        eq: () => ({ maybeSingle: () => Promise.resolve({ data: { full_name: options.existingFullName ?? null }, error: null }) }),
      }),
    }),
  }
  return { client, updates }
}

const ok = () => vi.fn().mockResolvedValue({ tripId: 'trip-1' })
const INPUT = { userId: 'user-1', code: 'ABCD-1234', profileUpdate: { first_name: 'Ada', last_name: 'Lovelace', full_name: 'Ada Lovelace' } }

describe('finalizeSignup', () => {
  it('writes the profile and makes exactly one invitation call', async () => {
    const { client, updates } = makeClient()
    const accept = ok()
    expect(await finalizeSignup(INPUT, client, accept)).toEqual({ ok: true, errors: [], refused: false })
    expect(updates).toEqual([INPUT.profileUpdate])
    expect(accept).toHaveBeenCalledTimes(1)
    expect(accept).toHaveBeenCalledWith('ABCD-1234')
  })

  it('a code someone else used is a plain, final message', async () => {
    const { client } = makeClient()
    const result = await finalizeSignup(INPUT, client, vi.fn().mockRejectedValue(new InvitationRefused('This invitation has already been used.', 'invite_used')))
    expect(result).toEqual({ ok: false, errors: ['This invitation has already been used.'], refused: true })
  })

  it('a dropped connection is a retryable failure', async () => {
    const { client } = makeClient()
    const result = await finalizeSignup(INPUT, client, vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    expect(result.ok).toBe(false)
    expect(result.refused).toBe(false)
    expect(result.errors[0]).toMatch(/invitation/i)
  })

  it('fails when the profile update errors and no profile exists yet', async () => {
    const { client } = makeClient({ updateError: { message: 'boom' } })
    const result = await finalizeSignup(INPUT, client, ok())
    expect(result.ok).toBe(false)
    expect(result.errors[0]).toMatch(/profile/i)
  })

  it('tolerates a profile update error when the trigger already filled the row', async () => {
    const { client } = makeClient({ updateError: { message: 'boom' }, existingFullName: 'Ada Lovelace' })
    expect((await finalizeSignup(INPUT, client, ok())).ok).toBe(true)
  })

  it('a stored sign-up with no code uses nothing up', async () => {
    const { client } = makeClient()
    const accept = ok()
    expect((await finalizeSignup({ ...INPUT, code: undefined }, client, accept)).ok).toBe(true)
    expect(accept).not.toHaveBeenCalled()
  })
})

const PENDING: PendingSignupPayload = {
  invitationId: 'inv-1',
  code: 'ABCD-1234',
  email: 'ada@example.invalid',
  tripId: 'trip-1',
  firstName: 'Ada',
  lastName: 'Lovelace',
  avatarData: { type: 'icon', icon: 'mountain', bgColor: '#0ea5e9' },
}

describe('pending signup storage', () => {
  beforeEach(() => localStorage.clear())

  it('round-trips a payload through localStorage', () => {
    storePendingSignup(PENDING)
    expect(readPendingSignup()).toEqual(PENDING)
    clearPendingSignup()
    expect(readPendingSignup()).toBeNull()
  })

  it('returns null for corrupt or missing payloads', () => {
    expect(readPendingSignup()).toBeNull()
    localStorage.setItem('trips:pending-signup', 'not-json')
    expect(readPendingSignup()).toBeNull()
    localStorage.setItem('trips:pending-signup', JSON.stringify({ firstName: 'Ada' }))
    expect(readPendingSignup()).toBeNull()
  })
})

describe('profileUpdateFromPending', () => {
  it('builds the users-row update including avatar data', () => {
    expect(profileUpdateFromPending(PENDING)).toEqual({ first_name: 'Ada', last_name: 'Lovelace', full_name: 'Ada Lovelace', avatar_data: PENDING.avatarData, avatar_url: null })
  })

  it('omits avatar fields when no avatar was chosen', () => {
    expect(profileUpdateFromPending({ ...PENDING, avatarData: null })).toEqual({ first_name: 'Ada', last_name: 'Lovelace', full_name: 'Ada Lovelace' })
  })
})

describe('reconcilePendingSignup (the email-link return)', () => {
  beforeEach(() => localStorage.clear())

  it('does nothing without a stored payload', async () => {
    const { client, updates } = makeClient()
    const accept = ok()
    expect(await reconcilePendingSignup('user-1', 'ada@example.invalid', client, accept)).toBe(false)
    expect(updates).toHaveLength(0)
    expect(accept).not.toHaveBeenCalled()
  })

  it('accepts the invitation even though the trigger already filled the name, then clears the payload', async () => {
    storePendingSignup(PENDING)
    const { client, updates } = makeClient({ existingFullName: 'Ada Lovelace' })
    const accept = ok()
    expect(await reconcilePendingSignup('user-1', 'Ada@example.invalid', client, accept)).toBe(true)
    expect(updates).toEqual([profileUpdateFromPending(PENDING)])
    expect(accept).toHaveBeenCalledWith('ABCD-1234')
    expect(readPendingSignup()).toBeNull()
  })

  it("leaves another person's payload alone", async () => {
    storePendingSignup(PENDING)
    const { client } = makeClient()
    const accept = ok()
    expect(await reconcilePendingSignup('user-2', 'bea@example.invalid', client, accept)).toBe(false)
    expect(accept).not.toHaveBeenCalled()
    expect(readPendingSignup()).toEqual(PENDING)
  })

  it('an older payload without an address counts only while the profile has no name', async () => {
    const old = { ...PENDING, email: undefined }
    storePendingSignup(old)
    const named = makeClient({ existingFullName: 'Ada Lovelace' })
    const accept = ok()
    expect(await reconcilePendingSignup('user-1', 'ada@example.invalid', named.client, accept)).toBe(false)
    expect(accept).not.toHaveBeenCalled()
    expect(readPendingSignup()).toBeNull()
  })

  it('keeps the payload after a dropped connection, and clears it after a final refusal', async () => {
    storePendingSignup(PENDING)
    const { client } = makeClient()
    expect(await reconcilePendingSignup('user-1', PENDING.email, client, vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))).toBe(false)
    expect(readPendingSignup()).toEqual(PENDING)
    expect(await reconcilePendingSignup('user-1', PENDING.email, client, vi.fn().mockRejectedValue(new InvitationRefused('Used.', 'invite_used')))).toBe(false)
    expect(readPendingSignup()).toBeNull()
  })
})
