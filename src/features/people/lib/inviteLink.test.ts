import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { inviteUrl, joinPath, inviteShareText, describeInviteLink, joinRefusalMessage, NOT_A_LINK_MESSAGE } from './inviteLink'

describe('invite link addresses', () => {
  it('builds the join path through appPath, upper-cased and encoded', () => {
    expect(joinPath('abc123')).toBe('/join/ABC123')
    expect(joinPath(' a b ')).toBe('/join/A%20B')
    expect(joinPath('abc123', { auto: true })).toBe('/join/ABC123?auto=1')
  })
  it('puts the site in front', () => {
    expect(inviteUrl('abc123', 'https://trips.example')).toBe('https://trips.example/join/ABC123')
  })
})

describe('inviteShareText', () => {
  it('names the organiser when known', () => {
    expect(inviteShareText({ tripName: 'Sicily', inviterName: ' Sam ', url: 'https://x/join/A' })).toBe("Sam has invited you to Sicily on Trips. Tap to join and say if you're coming: https://x/join/A")
  })
  it('still reads well without a name', () => {
    expect(inviteShareText({ tripName: 'Sicily', url: 'https://x/join/A' })).toBe("You're invited to Sicily on Trips. Tap to join and say if you're coming: https://x/join/A")
  })
})

describe('describeInviteLink', () => {
  it('says who can still use a live link', () => {
    expect(describeInviteLink({ state: 'live', current_uses: 1, max_uses: 30 }, '4 Jan')).toBe('1 person has joined (up to 30). Works until 4 Jan.')
    expect(describeInviteLink({ state: 'live', current_uses: 0, max_uses: null }, '4 Jan')).toBe('0 people have joined. Works until 4 Jan.')
  })
  it('says why a link no longer works', () => {
    expect(describeInviteLink({ state: 'revoked', current_uses: 2, max_uses: 30 }, 'x')).toBe('Switched off. 2 people have joined.')
    expect(describeInviteLink({ state: 'used_up', current_uses: 30, max_uses: 30 }, 'x')).toBe('Full: 30 people have joined.')
    expect(describeInviteLink({ state: 'expired', current_uses: 1, max_uses: 30 }, '4 Jan')).toBe('Ran out on 4 Jan. 1 person has joined.')
  })
})

describe('joinRefusalMessage', () => {
  it('uses plain words for every refusal the database gives', () => {
    for (const h of ['revoked', 'expired', 'used_up', 'removed', 'not_found', 'not_a_link']) expect(joinRefusalMessage(h)).toMatch(/organiser/)
    expect(joinRefusalMessage('whatever')).toBe("We couldn't add you to this trip. Please try again.")
  })
})

describe('the wording shared with the database', () => {
  const migration = readFileSync(new URL('../../../../supabase/migrations/20261222140000_people_waitlist_invites.sql', import.meta.url), 'utf8')
  it('NOT_A_LINK_MESSAGE is the exact message join_trip_via_link raises for a personal code', () => {
    expect(migration).toContain(`'${NOT_A_LINK_MESSAGE}'`)
  })
  it('every refusal hint the client words has a matching hint in the database', () => {
    for (const h of ['revoked', 'expired', 'used_up', 'removed', 'not_found', 'not_a_link']) expect(migration).toContain(`HINT = '${h}'`)
  })
})
