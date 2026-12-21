import { describe, it, expect } from 'vitest'
import { resetHashKind, resetLinkView, type ResetLinkFacts } from './resetLinkState'

const facts = (o: Partial<ResetLinkFacts> = {}): ResetLinkFacts => ({
  hashKind: 'none',
  recoveryEventSeen: false,
  signedOutSeen: false,
  sessionPresent: false,
  timedOut: false,
  ...o,
})

describe('resetHashKind', () => {
  it('recognises a recovery link, an error link and a plain address', () => {
    expect(resetHashKind('#access_token=a&refresh_token=b&type=recovery')).toBe('recovery')
    expect(resetHashKind('#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid')).toBe('error')
    expect(resetHashKind('')).toBe('none')
    expect(resetHashKind('#type=signup&access_token=a')).toBe('none')
  })
  it('an error wins over a recovery marker', () => {
    expect(resetHashKind('#type=recovery&error=access_denied')).toBe('error')
  })
})

describe('resetLinkView', () => {
  it('shows the form once Supabase announces a recovery', () => {
    expect(resetLinkView(facts({ recoveryEventSeen: true, sessionPresent: true }))).toBe('form')
  })
  it('shows the form for a recovery address with a session even if the event was missed', () => {
    expect(resetLinkView(facts({ hashKind: 'recovery', sessionPresent: true }))).toBe('form')
  })
  it('waits while a recovery address has no session yet, then gives up', () => {
    expect(resetLinkView(facts({ hashKind: 'recovery' }))).toBe('checking')
    expect(resetLinkView(facts({ hashKind: 'recovery', timedOut: true }))).toBe('expired')
  })
  it('a plain signed-in session is NOT enough', () => {
    expect(resetLinkView(facts({ sessionPresent: true }))).toBe('checking')
    expect(resetLinkView(facts({ sessionPresent: true, timedOut: true }))).toBe('expired')
  })
  it('a plain session plus an error address says the link has expired straight away', () => {
    expect(resetLinkView(facts({ hashKind: 'error', sessionPresent: true }))).toBe('expired')
  })
  it('signing out while waiting expires the link', () => {
    expect(resetLinkView(facts({ hashKind: 'recovery', signedOutSeen: true }))).toBe('expired')
  })
})
