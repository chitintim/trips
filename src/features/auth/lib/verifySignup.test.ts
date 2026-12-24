import { describe, expect, it, vi } from 'vitest'
import { completeSignupVerification, hadAccount, type VerifyDeps } from './verifySignup'

const deps = (o: Partial<VerifyDeps> = {}): VerifyDeps & { verifyOtp: ReturnType<typeof vi.fn>; setPassword: ReturnType<typeof vi.fn> } =>
  ({ verifyOtp: vi.fn().mockResolvedValue({ userId: 'u1' }), setPassword: vi.fn().mockResolvedValue({}), ...o }) as never
const base = { email: 'a@b.co', code: '123456', mode: 'otp' as const, password: '' }

describe('completeSignupVerification', () => {
  it('code mode: verifies and never touches the password', async () => {
    const d = deps()
    expect(await completeSignupVerification(base, d)).toEqual({ ok: true, userId: 'u1', passwordSaved: false, passwordNote: null })
    expect(d.verifyOtp).toHaveBeenCalledWith('a@b.co', '123456')
    expect(d.setPassword).not.toHaveBeenCalled()
  })

  it('password mode: sets the password only after the code is verified (PPL-23)', async () => {
    const order: string[] = []
    const d = deps({
      verifyOtp: vi.fn(async () => { order.push('verify'); return { userId: 'u1' } }),
      setPassword: vi.fn(async () => { order.push('password'); return {} }),
    })
    const r = await completeSignupVerification({ ...base, mode: 'password', password: 'hunter22' }, d)
    expect(r).toMatchObject({ ok: true, passwordSaved: true, passwordNote: null })
    expect(order).toEqual(['verify', 'password'])
    expect(d.setPassword).toHaveBeenCalledWith('hunter22')
  })

  it('a wrong code stops everything and never sets a password', async () => {
    const d = deps({ verifyOtp: vi.fn().mockResolvedValue({ userId: null, errorMessage: 'Token has expired or is invalid' }) })
    const r = await completeSignupVerification({ ...base, mode: 'password', password: 'hunter22' }, d)
    expect(r).toMatchObject({ ok: false })
    expect((r as { message: string }).message).toMatch(/Send the code again/)
    expect(d.setPassword).not.toHaveBeenCalled()
  })

  it('no user back from a verified code is a failure', async () => {
    expect((await completeSignupVerification(base, deps({ verifyOtp: vi.fn().mockResolvedValue({ userId: null }) }))).ok).toBe(false)
  })

  it('a password that cannot be saved keeps the account and says so', async () => {
    const d = deps({ setPassword: vi.fn().mockResolvedValue({ errorMessage: 'weak' }) })
    const r = await completeSignupVerification({ ...base, mode: 'password', password: 'x' }, d)
    expect(r).toMatchObject({ ok: true, userId: 'u1', passwordSaved: false })
    expect((r as { passwordNote: string }).passwordNote).toMatch(/add one later/)
  })
})

describe('somebody who already had an account (review 143 item 17)', () => {
  it('signs in with the code and keeps their password, even with one typed', async () => {
    const d = deps({ verifyOtp: vi.fn().mockResolvedValue({ userId: 'u1', existing: true }) })
    expect(await completeSignupVerification({ ...base, mode: 'password', password: 'hunter22' }, d)).toEqual({ ok: true, userId: 'u1', passwordSaved: false, passwordNote: null, existing: true })
    expect(d.setPassword).not.toHaveBeenCalled()
  })

  it('is told by an address confirmed well before this sign-in', () => {
    expect(hadAccount({ email_confirmed_at: '2026-11-01T10:00:00Z', last_sign_in_at: '2026-12-24T10:00:00Z' })).toBe(true)
    expect(hadAccount({ email_confirmed_at: '2026-12-24T10:00:00Z', last_sign_in_at: '2026-12-24T10:00:00.400Z' })).toBe(false)
    expect(hadAccount({})).toBe(false)
    expect(hadAccount(null)).toBe(false)
  })
})
