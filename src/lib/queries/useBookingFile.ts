import { supabase } from '../supabase'
import { useAuth } from '../../hooks/useAuth'
import { KEPT_FILES_CACHE } from '../offline/savedCopy'
import { isPdfFile, prepareImageForReading } from '../receiptUpload'
import { newClientId } from '../submitGuard'
import { useEssentials } from './useEssentials'

/** A ticket, voucher or PDF kept with a booking, in the private `receipts` bucket under `<uploader>/bookings/`. */
export interface BookingFile {
  /** Storage path, as saved in `bookings.document_url`. */
  path: string
  isPdf: boolean
}

export interface UseBookingFilesResult {
  /** False while files cannot be attached yet: draw no "Add a file". */
  available: boolean
  /** Uploads, then resolves the path to save with the booking as `document_url`. */
  upload: (file: File) => Promise<string>
  /** An address to show it from. The file is also kept on this phone once opened, so it opens again without signal. */
  open: (path: string) => Promise<string>
}

/** The file of a booking, or null: none, or an old `https://` link (which is shown as a link). */
export function bookingFileOf(booking: { document_url?: string | null }): BookingFile | null {
  const path = booking.document_url?.trim()
  return path && !/^https?:/i.test(path) ? { path, isPdf: /\.pdf$/i.test(path) } : null
}

/** The bucket's own limit. */
export const BOOKING_FILE_MAX_BYTES = 3 * 1024 * 1024
/** A signed link lasts this long: somebody taken off the trip loses the file within five minutes. */
export const BOOKING_LINK_SECONDS = 300
export const KEPT_FILES_MAX = 20
const LINK_WAIT_MS = 6000
const NOT_OPENED = "Couldn't open the file. Check your connection and try again."

const TYPES: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', heic: 'image/heic', heif: 'image/heif', pdf: 'application/pdf' }

/** Checks, shrinks (photos, as receipts are) and uploads into the caller's own booking folder. Throws an Error with words for the person. */
export async function uploadBookingFile(file: File, userId: string): Promise<string> {
  const name = file.name.toLowerCase()
  const type = (file.type || '').toLowerCase()
  const pdf = isPdfFile(file)
  if (!pdf && !/^image\/(jpe?g|png|heic|heif)$/.test(type) && !/\.(jpe?g|png|heic|heif)$/.test(name)) {
    throw new Error('Choose a photo (JPG, PNG or HEIC) or a PDF.')
  }
  if (file.size <= 0) throw new Error('This file looks empty.')
  if (file.size > (pdf ? BOOKING_FILE_MAX_BYTES : 15 * 1024 * 1024)) throw new Error(pdf ? 'This PDF is over 3 MB. Choose a smaller one.' : 'This photo is too big. Try a screenshot of it.')
  const ready = pdf ? file : await prepareImageForReading(file)
  if (ready.size > BOOKING_FILE_MAX_BYTES) throw new Error('This photo is still over 3 MB. Try a screenshot of it.')
  const ext = pdf ? 'pdf' : (Object.keys(TYPES).find((e) => TYPES[e] === ready.type) ?? (/\.png$/i.test(ready.name) ? 'png' : 'jpg'))
  const path = `${userId}/bookings/${newClientId()}.${ext}`
  const { error } = await supabase.storage.from('receipts').upload(path, ready, { cacheControl: '3600', upsert: false, contentType: TYPES[ext] })
  if (error) throw new Error("Couldn't upload the file. Check your connection and try again.")
  return path
}

/** Key in the kept-files cache. The trip is in it, so that losing access to a trip can delete that trip's files. */
export const keptFileKey = (tripId: string, path: string) => `/__kept-files/${tripId}/${path}`

async function cache(): Promise<Cache | null> {
  try {
    return typeof caches === 'undefined' ? null : await caches.open(KEPT_FILES_CACHE)
  } catch {
    return null // private browsing: nothing is kept
  }
}

async function keep(store: Cache, key: string, file: Blob): Promise<void> {
  try {
    await store.put(key, new Response(file, { headers: { 'content-type': file.type || 'application/octet-stream', 'x-kept-at': String(Date.now()) } }))
    const all = await store.keys()
    for (const old of all.slice(0, Math.max(0, all.length - KEPT_FILES_MAX))) await store.delete(old)
  } catch {
    /* no room: it still opens now */
  }
}

/** The server said no (not merely out of reach): the person may not see it any more, or it is gone. */
const refused = (error: unknown): boolean => {
  const e = error as { status?: number; statusCode?: string | number } | null
  return [400, 401, 403, 404].includes(Number(e?.status ?? e?.statusCode))
}

function signedLink(path: string): Promise<{ url: string | null; refused: boolean }> {
  const asked = supabase.storage
    .from('receipts')
    .createSignedUrl(path, BOOKING_LINK_SECONDS)
    .then(({ data, error }) => ({ url: data?.signedUrl ?? null, refused: !!error && refused(error) }))
    .catch(() => ({ url: null, refused: false }))
  const late = new Promise<{ url: null; refused: false }>((done) => setTimeout(() => done({ url: null, refused: false }), LINK_WAIT_MS))
  return Promise.race([asked, late])
}

export async function openBookingFile(tripId: string, path: string): Promise<string> {
  const store = await cache()
  const key = keptFileKey(tripId, path)
  const kept = await store?.match(key).catch(() => undefined)
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false
  if (kept && offline) return URL.createObjectURL(await kept.blob())
  // Asked each time there is signal, so that somebody who has lost access is not answered from the phone.
  const link = offline ? { url: null, refused: false } : await signedLink(path)
  if (link.refused) {
    await store?.delete(key).catch(() => false)
    throw new Error("You can't open this file any more, or it has been removed.")
  }
  if (kept) return URL.createObjectURL(await kept.blob())
  if (!link.url) throw new Error(NOT_OPENED)
  // The signed link stays in here: whoever holds it can read the file, so it is never handed to a tab, a picture or an address bar.
  let file: Blob
  try {
    const res = await fetch(link.url)
    if (!res.ok) throw new Error(`fetch failed: ${res.status}`)
    file = await res.blob()
  } catch {
    throw new Error(NOT_OPENED)
  }
  if (store) await keep(store, key, file)
  return URL.createObjectURL(file)
}

export function useBookingFiles(tripId: string | undefined): UseBookingFilesResult {
  const { user } = useAuth()
  // The essentials and the file rules arrive with the same migration, and both are for people on the trip.
  const { available } = useEssentials(tripId)
  return {
    available: available && !!user,
    upload: (file) => (user ? uploadBookingFile(file, user.id) : Promise.reject(new Error('Please sign in first.'))),
    open: (path) => openBookingFile(tripId ?? '', path),
  }
}
