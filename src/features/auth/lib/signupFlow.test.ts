import { beforeEach, describe, expect, it, vi } from 'vitest'
import { completeSignupVerification, hadAccount } from './verifySignup'
import { clearSignupFlow, markSignupFlowRecorded, readSignupFlow, signupFlow } from './signupFlow'

/** What Auth hands back after the code: `flows` is what invite-signup recorded on the account while it was not confirmed. */
const user = (confirmed: string, signedIn: string, flows?: string[]) => ({
  email_confirmed_at: confirmed,
  last_sign_in_at: signedIn,
  app_metadata: flows ? { signup_flows: flows } : {},
})

// vitest runs in the node environment, which has no localStorage.
const kept = new Map<string, string>()
vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) })

describe('was this account already there when this sign-up began? (behaviour review 159 S1)', () => {
  beforeEach(() => clearSignupFlow())

  it('a lost answer then a second code: the new person is still finished as new, however long it took', async () => {
    const flow = signupFlow('new@example.test')
    const later = user('2027-01-01T10:00:00Z', '2027-01-01T11:30:00Z', [flow.token])
    expect(hadAccount(later, { ...flow, recorded: true })).toBe(false)
    const setPassword = vi.fn(async () => ({}))
    const out = await completeSignupVerification(
      { email: 'new@example.test', code: '123456', mode: 'password', password: 'chosen-password' },
      { verifyOtp: async () => ({ userId: 'u', existing: hadAccount(later, flow) }), setPassword },
    )
    expect(out).toMatchObject({ ok: true, passwordSaved: true })
    expect(setPassword).toHaveBeenCalledWith('chosen-password')
  })

  it('an account that was confirmed before this sign-up began is theirs, however recently', () => {
    const flow = { ...signupFlow('old@example.test'), recorded: true }
    expect(hadAccount(user('2027-01-01T10:00:00Z', '2027-01-01T10:00:05Z', ['another-sign-up-0000']), flow)).toBe(true)
    expect(hadAccount(user('2027-01-01T10:00:00Z', '2027-01-01T10:00:05Z'), flow)).toBe(true)
  })

  it('the same address keeps the same sign-up over a reload and a second tab; another address, or a day later, starts again', () => {
    const first = signupFlow('A@Example.test ')
    markSignupFlowRecorded('a@example.test')
    expect(signupFlow('a@example.test')).toEqual({ token: first.token, recorded: true })
    expect(readSignupFlow('a@example.test')?.token).toBe(first.token)
    expect(readSignupFlow('b@example.test')).toBeNull()
    expect(signupFlow('b@example.test').token).not.toBe(first.token)
    clearSignupFlow()
    const again = signupFlow('a@example.test')
    vi.useFakeTimers()
    vi.setSystemTime(Date.now() + 25 * 3_600_000)
    expect(signupFlow('a@example.test').token).not.toBe(again.token)
    vi.useRealTimers()
  })

  it('a server that records nothing (not deployed yet, or no answer at all) is read as before', () => {
    const flow = signupFlow('a@example.test')
    expect(hadAccount(user('2026-11-01T10:00:00Z', '2027-01-01T10:00:00Z'), flow)).toBe(true)
    expect(hadAccount(user('2027-01-01T10:00:00Z', '2027-01-01T10:00:00.400Z'), flow)).toBe(false)
  })
})
