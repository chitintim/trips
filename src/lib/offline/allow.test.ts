import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { QueryClient, type QueryKey } from '@tanstack/react-query'
import { keptScope, scrub, LEFT_OUT } from './allow'
import { buildCopy, putBack, usableCopy, COPY_VERSION } from './record'

const ME = 'user-1'
const T = 'trip-1'

/** Every query key the app has, and whether it may be kept on the device. A new key must be added here. */
const KEPT: QueryKey[] = [
  ['trips'], ['currentUser', ME],
  ...['detail', 'participants', 'sections', 'options', 'votes', 'questionPasses', 'selections', 'actions', 'checklists', 'expenses', 'settlements',
    'settlementCarryovers', 'timeline', 'bookings', 'places', 'notes', 'essentials'].map((d) => ['trip', T, d]),
  ['trip', T, 'participants', 'all'], ['trip', T, 'expenses', 'claimResponses'], ['trip', T, 'activityFeed', 100], ['trip', T, 'activityFeed', 5],
]
const NEVER: QueryKey[] = [
  ['currentUser', 'somebody-else'],
  ['trip', T, 'chatMessages'], ['trip', T, 'chatActions'], ['trip', T, 'chatThread', ME], ['trip', T, 'proposals'], ['trip', T, 'notifications'],
  ['trip', T, 'comments'], ['trip', T, 'reactions'], ['trip', T, 'confirmationSummary'], ['trip', T, 'expenses', 'e1'], ['trip', T, 'expenses', 'e1', 'history'],
  ['trip', T, 'activityFeed', 500], ['payees', 'u1', 'u2'], ['payees', 'mine', ME], ['emailLog', T, 50], ['invitations'], ['trip', T, 'invitations'],
  ['invitationAdminDetails'], ['invitationPreview', 'CODE'], ['invitationMembership', T, ME], ['claimLink', 'CODE'], ['expenseClaims', 'e1'], ['expense', 'e1'],
  ['calendarLinks'], ['adminUsers'], ['adminUserTripCounts'], ['adminHealth'], ['adminChatSettings'], ['aiUsage', 30], ['unfinished-deletions'],
  ['siteAnnouncements', 'visible', ME], ['chatAvailability', T], ['carryoverCandidates', T, ME], ['leftoverNotices', T, ME], ['leftoversPreview', 'e1', 'm', null],
  ['applyDeadlinePreview', 'e1'], ['mayChangeExpenseMoney', 'e1', ME], ['leaveCheck', T], ['deleteCheck', T], ['profile-zone', ME], ['profile-mutes', ME],
  ['account-deletion-state', ME], ['account-deletion-check'], ['test-accounts'], ['calendar-links'], ['setTripChat'], ['fx-latest'],
  ['email-choices', ME], ['group-update', T],
  // Addresses, payees and people, however the key is put together: never written to the phone.
  ['trip', T, 'emails'], ['trip', T, 'contacts'], ['trip', T, 'payees'], ['trip', T, 'payees', ME], ['trip', T, 'people'], ['trip', T, 'unplaced'],
  ['currentUser', ME, 'payees'], ['currentUser', ME, 'emails'],
]

describe('what may be kept on the device', () => {
  it('keeps the allow-list and nothing else', () => {
    for (const key of KEPT) expect(keptScope(key, ME), JSON.stringify(key)).not.toBeNull()
    for (const key of NEVER) expect(keptScope(key, ME), JSON.stringify(key)).toBeNull()
  })

  it('knows the first word of every key written out in src/', () => {
    const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : [join(dir, n)]))
    const heads = new Set<string>()
    for (const file of files('src').filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f))) {
      const source = readFileSync(file, 'utf8')
      for (const m of source.matchAll(/(?:queryKey:|Key = \([^)]*\) =>|const [A-Z_]*KEY =|\b(?:all|visible|admin): (?:\([^)]*\) => )?)\s*\[\s*'([\w-]+)'/g)) heads.add(m[1])
    }
    const known = new Set([...KEPT, ...NEVER].map((k) => k[0] as string))
    expect([...heads].filter((h) => !known.has(h))).toEqual([])
  })
})

const SECRETS = {
  payment_details: 'SECRET-bank',
  payment_handles: [{ revolut: 'SECRET-revolut' }],
  paypal: 'SECRET-paypal',
  iban: 'SECRET-iban',
  sort_code: 'SECRET-sort',
  allocation_link: { code: 'SECRET-claim' },
  invite_code: 'SECRET-invite',
  token: 'SECRET-token',
  token_hash: 'SECRET-hash',
  calendar_url: 'webcal://x.invalid/SECRET-cal',
  attachment: 'https://x.invalid/storage/v1/object/sign/receipts/a.pdf?token=SECRET-signed',
  note: 'Join with https://trips.example.test/join/SECRETCODE or https://x.invalid/functions/v1/calendar?token=SECRET-feed thanks',
  jwt: 'eyJSECRETAAAAAAA.eyJSECRETBBBBBBB.SECRETCCCCCCCC',
}

describe('the saved copy, by field', () => {
  it('drops secrets planted inside every kept query', () => {
    const client = new QueryClient()
    for (const key of KEPT) client.setQueryData(key, [{ id: 'row', currency: 'GBP', payment_date: '2027-01-01', payment_method: 'bank', nested: { ...SECRETS } }])
    for (const tripId of [T, '']) {
      const copy = buildCopy(client, ME, tripId)!
      const bytes = JSON.stringify(copy)
      expect(bytes).not.toMatch(/SECRET/)
      expect(bytes).toContain('payment_date')
      expect(bytes).toContain('payment_method')
      expect(bytes).toContain(LEFT_OUT)
    }
    expect(buildCopy(client, ME, T)!.queries).toHaveLength(KEPT.length - 1)
  })

  it('leaves ordinary words and links alone', () => {
    const value = { a: 'Door code 4821, see https://maps.example.test/place?q=1', currency: 'JPY', document_url: 'u1/bookings/x.pdf' }
    expect(scrub(value)).toEqual(value)
  })

  it('is as old as its oldest part, needs them all, and comes back without overwriting', () => {
    const client = new QueryClient()
    const set = (part: string, at: number) => client.setQueryData(['trip', T, part], { part }, { updatedAt: at })
    set('detail', 5000)
    set('timeline', 1000)
    set('bookings', 7000)
    expect(buildCopy(client, ME, T)).toBeNull()
    set('expenses', 9000)
    const copy = buildCopy(client, ME, T)!
    expect(copy.savedAt).toBe(1000)

    const fresh = new QueryClient()
    fresh.setQueryData(['trip', T, 'detail'], { part: 'newer' })
    const put = putBack(fresh, copy)
    expect(put).toHaveLength(3)
    expect(fresh.getQueryData(['trip', T, 'detail'])).toEqual({ part: 'newer' })
    expect(fresh.getQueryState(['trip', T, 'timeline'])!.dataUpdatedAt).toBe(1000)
  })

  it('throws away another version, another person and a copy over 60 days old', () => {
    const copy = { v: COPY_VERSION, userId: ME, tripId: T, savedAt: 0, openedAt: 0, queries: [] }
    expect(usableCopy(copy, ME, T, 1000)).toBe(true)
    expect(usableCopy({ ...copy, v: COPY_VERSION + 1 }, ME, T, 1000)).toBe(false)
    expect(usableCopy(copy, 'other', T, 1000)).toBe(false)
    expect(usableCopy(copy, ME, T, 61 * 86_400_000)).toBe(false)
  })
})
