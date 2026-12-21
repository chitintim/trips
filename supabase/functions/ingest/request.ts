// What `ingest` accepts, checked BEFORE a rate-limit token or any money is spent (finding AI-12):
// sizes, shapes and file types. Pure, so it is unit-tested without a network.

import { AiCallError } from '../_shared/aiError.ts'
import { ValidationError } from '../_shared/errors.ts'
import { checkReceiptFile, fromBase64, sniffMediaType, type ReceiptMediaType } from '../parse-receipt/fileType.ts'
import { URL_MAX_LENGTH } from './safeFetch.ts'

/** Pasted text. */
export const MAX_TEXT_CHARS = 50_000
/** base64 text of a file: a 10 MB PDF is ~13.98M characters; the per-type byte caps (3.6 MB image, 10 MB PDF) are applied after decoding. */
export const MAX_FILE_BASE64_CHARS = 14_000_000
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/
/** Declared types we accept. HEIC is not here: the model cannot read it (the app converts photos before sharing). */
const DECLARED_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif', 'application/pdf'])

export interface IngestInput {
  tripId: string
  text: string | null
  url: string | null
  /** `bytes` is the decoded file, decoded once here and reused for the page count. */
  file: { base64: string; bytes: Uint8Array; mediaType: ReceiptMediaType; pages: number | null } | null
}

/** Validates the request body. Throws ValidationError (422), or AiCallError too_large / unsupported_type, with plain wording. */
export function parseIngestRequest(body: unknown): IngestInput {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ValidationError('Send what you want read, and the trip it is for.')
  const b = body as Record<string, unknown>
  const tripId = b.trip_id
  if (typeof tripId !== 'string' || !UUID_RE.test(tripId)) throw new ValidationError('Choose a trip first.')
  const text = typeof b.text === 'string' && b.text.trim() ? b.text : null
  const url = typeof b.url === 'string' && b.url.trim() ? b.url.trim() : null
  const imageRaw = typeof b.image_base64 === 'string' && b.image_base64 ? b.image_base64 : null
  if (b.text != null && typeof b.text !== 'string') throw new ValidationError('That text could not be read.')
  if (!text && !url && !imageRaw) throw new ValidationError('Paste some text or a link, or share a photo or PDF.')
  if (text && text.length > MAX_TEXT_CHARS) throw new AiCallError('too_large', `text ${text.length} chars`, `That's too much text to read in one go (the limit is ${MAX_TEXT_CHARS.toLocaleString('en-GB')} characters). Paste a shorter piece.`)
  if (url && url.length > URL_MAX_LENGTH) throw new AiCallError('too_large', `url ${url.length} chars`, 'That link is too long.')

  let file: IngestInput['file'] = null
  if (imageRaw) {
    const declared = typeof b.image_media_type === 'string' ? b.image_media_type.toLowerCase().split(';')[0].trim() : ''
    if (declared && !DECLARED_TYPES.has(declared)) throw new AiCallError('unsupported_type', `type ${declared.slice(0, 40)}`)
    if (imageRaw.length > MAX_FILE_BASE64_CHARS) throw new AiCallError('too_large', `file ${imageRaw.length} chars`)
    const clean = imageRaw.replace(/\s+/g, '')
    if (!BASE64_RE.test(clean) || clean.length % 4 === 1) throw new AiCallError('unreadable', 'not base64')
    let bytes: Uint8Array
    try {
      bytes = fromBase64(clean)
    } catch {
      throw new AiCallError('unreadable', 'bad base64')
    }
    // The bytes must really be an image or a PDF (a label alone is not enough: the model would refuse it and the token would be spent).
    if (!sniffMediaType(bytes)) throw new AiCallError('unsupported_type', 'not an image or pdf')
    const mediaType = checkReceiptFile(bytes, declared || null, 'upload')
    file = { base64: clean, bytes, mediaType, pages: null }
  }
  return { tripId, text, url, file }
}

/** What to hold for the call: a flat 0.05, more for a long PDF (0.05 a page, never over the 0.50 daily cap for this feature). */
export function ingestEstimateUsd(file: IngestInput['file'], pdfPages: number): number {
  if (file?.mediaType === 'application/pdf') return Math.min(0.5, Math.max(0.05, Math.round(Math.max(1, pdfPages) * 0.05 * 100) / 100))
  return 0.05
}
