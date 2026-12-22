/**
 * The pure parts of the /share page: where a shared item comes from, which trips it can go to, and what
 * the person is told afterwards. Nothing here sends anything anywhere; the page does that only on a tap.
 */
import { appPath } from '../lib/appPath'
import { tripToday } from '../lib/time'
import type { Trip } from '../types'

export const SHARE_CACHE = 'trips-share-target-v1'
/** Where the service worker (public/sw.js) leaves the shared item. Must equal the key sw.js writes after the build rewrite. */
export const sharePayloadUrl = (): string => appPath('__share-payload__')

export interface SharedImage {
  base64: string
  media_type: string
  name: string
}

export interface SharePayload {
  title: string | null
  text: string | null
  url: string | null
  images: SharedImage[]
  received_at: string
}

/** 'share' = handed over by the phone's share sheet (via the service worker). 'link' = typed or clicked into the address bar. */
export type ShareSource = 'share' | 'link'

type CacheLike = { match(key: string): Promise<{ json(): Promise<unknown> } | undefined>; delete(key: string): Promise<boolean> }
type CachesLike = { open(name: string): Promise<CacheLike> }

const MAX_LINK_FIELD = 4000

const clip = (v: string | null): string | null => (v ? v.slice(0, MAX_LINK_FIELD) : null)

/**
 * Reads (and clears) what the service worker stashed, else what the address carries (?title=&text=&url=).
 * An item from the address is attacker-controllable (anyone can send you a link), so it is returned as a
 * 'link' source: the page shows it and waits for "Use this" before it counts as shared.
 */
export async function readSharedPayload(
  deps: { caches?: CachesLike; search: string; payloadUrl: string } = {
    caches: typeof caches !== 'undefined' ? (caches as unknown as CachesLike) : undefined,
    search: typeof window !== 'undefined' ? window.location.search : '',
    payloadUrl: sharePayloadUrl(),
  }
): Promise<{ payload: SharePayload; source: ShareSource } | null> {
  if (deps.caches) {
    try {
      const cache = await deps.caches.open(SHARE_CACHE)
      const match = await cache.match(deps.payloadUrl)
      if (match) {
        const payload = (await match.json()) as SharePayload
        await cache.delete(deps.payloadUrl)
        return { payload: { ...payload, images: Array.isArray(payload.images) ? payload.images : [] }, source: 'share' }
      }
    } catch {
      // Cache Storage unavailable (private browsing, unsupported): fall through to the address.
    }
  }

  const params = new URLSearchParams(deps.search)
  const title = clip(params.get('title'))
  const text = clip(params.get('text'))
  const url = clip(params.get('url'))
  if (!title && !text && !url) return null
  return { payload: { title, text, url, images: [], received_at: new Date().toISOString() }, source: 'link' }
}

export type ShareStage = 'loading' | 'empty' | 'confirm_link' | 'pick_trip' | 'ingesting' | 'done' | 'error'

/** The first screen once something has been read. Never 'ingesting': nothing is sent until a tap. */
export function startingStage(read: { source: ShareSource } | null): ShareStage {
  if (!read) return 'empty'
  return read.source === 'link' ? 'confirm_link' : 'pick_trip'
}

/** Trips the shared item may be added to: ones the person is on (active), not archived, and that have not ended. */
export function eligibleShareTrips<T extends Pick<Trip, 'end_date' | 'time_zone'> & { is_member?: boolean }>(trips: T[] | undefined, today?: string): T[] {
  return (trips ?? []).filter((t) => t.is_member === true && !(t as { archived_at?: string | null }).archived_at && t.end_date.slice(0, 10) >= (today ?? tripToday(t)))
}

/** What the `ingest` function is given: the first photo, else the link, else the text (a link found in text counts as a link). */
export function buildIngestBody(payload: SharePayload, tripId: string): Record<string, unknown> {
  const body: Record<string, unknown> = { trip_id: tripId }
  const firstImage = payload.images[0]
  if (firstImage) {
    body.image_base64 = firstImage.base64
    body.image_media_type = firstImage.media_type
  } else if (payload.url) {
    body.url = payload.url
  } else {
    const combined = [payload.title, payload.text].filter(Boolean).join('\n')
    const urlMatch = combined.match(/https?:\/\/\S+/)
    if (urlMatch) body.url = urlMatch[0]
    else body.text = combined || payload.text || payload.title
  }
  return body
}

/** The link in a shared item, if any (used to hand an "option" over to the Plan's "Paste a link"). */
export function sharedLink(payload: SharePayload): string | null {
  if (payload.url) return payload.url
  const combined = [payload.title, payload.text].filter(Boolean).join('\n')
  return combined.match(/https?:\/\/\S+/)?.[0] ?? null
}

export type ShareOutcome = 'auto_applied' | 'staged_organiser' | 'staged_participant' | 'option'

/** The words under the result. Plain, and honest about who has to approve. */
export function shareOutcomeCopy(outcome: ShareOutcome): { icon: 'done' | 'send' | 'link'; text: string } {
  switch (outcome) {
    case 'auto_applied':
      return { icon: 'done', text: 'Added to the plan automatically. You can delete it from the trip if that was a mistake.' }
    case 'staged_participant':
      return { icon: 'send', text: 'Sent to the organisers to review. Nothing is added to the plan until one of them approves it.' }
    case 'option':
      return { icon: 'link', text: 'This looks like an option to compare. Open the trip, go to Plan and use "Paste a link" to add it.' }
    default:
      return { icon: 'done', text: 'Saved for your review. Nothing is added until you approve it in the trip chat.' }
  }
}
