import { describe, it, expect, vi } from 'vitest'
import { buildIngestBody, eligibleShareTrips, readSharedPayload, shareOutcomeCopy, sharedLink, sharePayloadUrl, startingStage, type SharePayload } from './shareFlow'
import { appPath } from '../lib/appPath'

const payload = (o: Partial<SharePayload> = {}): SharePayload => ({ title: null, text: null, url: null, images: [], received_at: '2026-12-21T10:00:00Z', ...o })

function fakeCaches(stored: SharePayload | null) {
  const del = vi.fn(async () => true)
  return {
    del,
    caches: { open: async () => ({ match: async () => (stored ? { json: async () => stored } : undefined), delete: del }) },
  }
}

describe('readSharedPayload', () => {
  it('reads from the same key the service worker writes (appPath), and clears it', async () => {
    const key = vi.fn()
    const del = vi.fn(async () => true)
    const caches = { open: async () => ({ match: async (k: string) => (key(k), { json: async () => payload({ text: 'hi' }) }), delete: del }) }
    const read = await readSharedPayload({ caches, search: '', payloadUrl: sharePayloadUrl() })
    expect(key).toHaveBeenCalledWith(appPath('__share-payload__'))
    expect(read?.source).toBe('share')
    expect(read?.payload.text).toBe('hi')
    expect(del).toHaveBeenCalledOnce()
  })

  it('an item from the address bar is a "link" source, never a "share"', async () => {
    const { caches } = fakeCaches(null)
    const read = await readSharedPayload({ caches, search: '?text=hello&url=https%3A%2F%2Fx.example', payloadUrl: '/__share-payload__' })
    expect(read?.source).toBe('link')
    expect(read?.payload.url).toBe('https://x.example')
  })

  it('nothing in the cache or the address is nothing shared; a broken cache falls back to the address', async () => {
    expect(await readSharedPayload({ caches: fakeCaches(null).caches, search: '', payloadUrl: '/k' })).toBeNull()
    const broken = { open: async () => { throw new Error('blocked') } }
    expect(await readSharedPayload({ caches: broken, search: '?text=a', payloadUrl: '/k' })).toMatchObject({ source: 'link' })
  })
})

describe('nothing is sent until a tap', () => {
  it('every starting screen waits: a share shows the trip picker, a link asks "Use this", nothing shows the empty state', () => {
    expect(startingStage({ source: 'share' })).toBe('pick_trip')
    expect(startingStage({ source: 'link' })).toBe('confirm_link')
    expect(startingStage(null)).toBe('empty')
    for (const read of [{ source: 'share' as const }, { source: 'link' as const }, null]) {
      expect(startingStage(read)).not.toBe('ingesting')
    }
  })
})

describe('eligibleShareTrips', () => {
  const t = (id: string, end: string, member?: boolean) => ({ id, end_date: end, is_member: member })
  it('lists only current trips the person is on', () => {
    const list = eligibleShareTrips([t('a', '2027-01-10', true), t('b', '2027-01-10', false), t('c', '2027-01-10'), t('d', '2026-12-01', true), t('e', '2026-12-21', true)], '2026-12-21')
    expect(list.map((x) => x.id)).toEqual(['a', 'e'])
  })
  it('handles no trips', () => {
    expect(eligibleShareTrips(undefined, '2026-12-21')).toEqual([])
  })
})

describe('buildIngestBody / sharedLink', () => {
  it('prefers a photo, then a link, then a link found in the text, then plain text', () => {
    expect(buildIngestBody(payload({ images: [{ base64: 'AA', media_type: 'image/png', name: 'a.png' }], url: 'https://x.example' }), 't1')).toEqual({ trip_id: 't1', image_base64: 'AA', image_media_type: 'image/png' })
    expect(buildIngestBody(payload({ url: 'https://x.example' }), 't1')).toEqual({ trip_id: 't1', url: 'https://x.example' })
    expect(buildIngestBody(payload({ text: 'see https://y.example/p now' }), 't1')).toEqual({ trip_id: 't1', url: 'https://y.example/p' })
    expect(buildIngestBody(payload({ title: 'Dinner', text: 'at 8' }), 't1')).toEqual({ trip_id: 't1', text: 'Dinner\nat 8' })
  })
  it('finds the link to hand to "Paste a link"', () => {
    expect(sharedLink(payload({ url: 'https://x.example' }))).toBe('https://x.example')
    expect(sharedLink(payload({ text: 'go https://y.example' }))).toBe('https://y.example')
    expect(sharedLink(payload({ text: 'no link' }))).toBeNull()
  })
})

describe('shareOutcomeCopy', () => {
  it('says who has to approve, in plain words', () => {
    expect(shareOutcomeCopy('staged_participant').text).toContain('Sent to the organisers')
    expect(shareOutcomeCopy('staged_organiser').text).toContain('approve')
    expect(shareOutcomeCopy('option').text).toContain('Paste a link')
  })
})
