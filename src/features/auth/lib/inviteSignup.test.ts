import { describe, expect, it, vi } from 'vitest'
import {
  checkInvitation,
  requestInviteSignup,
  resendErrorMessage,
  signupErrorMessage,
  verifyErrorMessage,
  type SignupErrorCode,
} from './inviteSignup'

const reply = (body: unknown) => vi.fn().mockResolvedValue({ json: async () => body })
const details = { code: 'ABCD1234', email: 'a@b.co', firstName: 'A', lastName: 'B' }

describe('checkInvitation', () => {
  it('returns the invitation and trip for a valid code and posts only the code', async () => {
    const f = reply({ status: 'valid', invitation_id: 'i1', trip_id: 't1' })
    expect(await checkInvitation('ABCD1234', f)).toEqual({ ok: true, invitationId: 'i1', tripId: 't1' })
    expect(JSON.parse(f.mock.calls[0][1].body as string)).toEqual({ action: 'check', code: 'ABCD1234' })
    expect(f.mock.calls[0][0]).toMatch(/\/functions\/v1\/invite-signup$/)
  })

  it('accepts a code with no trip', async () => {
    expect(await checkInvitation('X', reply({ status: 'valid', invitation_id: 'i1', trip_id: null }))).toEqual({ ok: true, invitationId: 'i1', tripId: null })
  })

  it.each(['invalid_code', 'revoked', 'used', 'expired', 'too_many'] as SignupErrorCode[])('passes %s through', async (code) => {
    expect(await checkInvitation('X', reply({ status: 'error', code }))).toEqual({ ok: false, code })
  })

  it('treats junk, an unknown code and a dropped connection as plain failures', async () => {
    expect(await checkInvitation('X', reply(null))).toEqual({ ok: false, code: 'unavailable' })
    expect(await checkInvitation('X', reply({ status: 'error', code: 'sql_exploded' }))).toEqual({ ok: false, code: 'unavailable' })
    expect(await checkInvitation('X', vi.fn().mockRejectedValue(new Error('offline')))).toEqual({ ok: false, code: 'network' })
  })
})

describe('requestInviteSignup', () => {
  it('maps the verify answer and sends no password', async () => {
    const f = reply({ status: 'verify', email_sent: true, invitation_id: 'i1', trip_id: 't1' })
    expect(await requestInviteSignup({ ...details, avatarData: { type: 'icon' } }, f)).toEqual({ ok: true, emailSent: true, invitationId: 'i1', tripId: 't1' })
    const sent = JSON.parse(f.mock.calls[0][1].body as string)
    expect(sent).toEqual({ action: 'signup', code: 'ABCD1234', email: 'a@b.co', first_name: 'A', last_name: 'B', avatar_data: { type: 'icon' } })
    expect(sent).not.toHaveProperty('password')
  })

  it('reports an email that could not be sent', async () => {
    const r = await requestInviteSignup(details, reply({ status: 'verify', email_sent: false, invitation_id: 'i1', trip_id: null }))
    expect(r).toMatchObject({ ok: true, emailSent: false })
  })

  it('says plainly when the code could not be sent', async () => {
    expect(await requestInviteSignup(details, reply({ status: 'error', code: 'email_failed' }))).toEqual({ ok: false, code: 'email_failed' })
    expect(signupErrorMessage('email_failed')).toBe('We couldn’t send your code just now. Please try again in a few minutes.')
  })

  it('maps errors and network failures', async () => {
    expect(await requestInviteSignup(details, reply({ status: 'error', code: 'bad_email' }))).toEqual({ ok: false, code: 'bad_email' })
    expect(await requestInviteSignup(details, vi.fn().mockRejectedValue(new Error('x')))).toEqual({ ok: false, code: 'network' })
  })
})

describe('plain words', () => {
  const all: SignupErrorCode[] = ['invalid_code', 'revoked', 'used', 'expired', 'bad_email', 'bad_details', 'too_many', 'unavailable', 'email_failed', 'network']
  it('has a sentence for every code, with no jargon', () => {
    for (const c of all) {
      const m = signupErrorMessage(c)
      expect(m.length).toBeGreaterThan(10)
      expect(m).not.toMatch(/supabase|rpc|500|null|undefined|invalid_code/i)
    }
  })
  it('tells expired and used links apart and names the organiser', () => {
    expect(signupErrorMessage('expired')).toMatch(/expired/)
    expect(signupErrorMessage('used')).toMatch(/already been used/)
    expect(signupErrorMessage('revoked')).toMatch(/cancelled/)
    expect(signupErrorMessage('used')).toMatch(/organiser/)
  })
  it('words the verify and resend failures', () => {
    expect(verifyErrorMessage('Token has expired or is invalid')).toMatch(/Send the code again/)
    expect(verifyErrorMessage('email rate limit exceeded')).toMatch(/wait/)
    expect(resendErrorMessage('For security purposes, you can only request this after 45 seconds')).toMatch(/wait a minute/)
    expect(resendErrorMessage(undefined)).toMatch(/try again/)
  })
})
