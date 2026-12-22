// Receipt file type + size rules for parse-receipt.

import { AiCallError } from '../_shared/aiError.ts'

/**
 * Raw image cap. The API's per-image limit is 5 MB and is applied to the
 * BASE64 text (base64 is 4/3 of the raw size), so the raw cap is
 * floor(5_000_000 * 3/4) = 3_750_000 less a safety margin = 3_600_000
 * (base64 of that = 4_800_000). Using decimal MB is deliberately the stricter
 * reading of "5 MB" (5 MiB would allow 3_932_160 raw). The client compresses
 * receipt photos to ~0.5 MB and caps the final file at 3 MiB (src/lib/receiptUpload.ts),
 * which is below this, so normal uploads never hit it.
 */
export const MAX_IMAGE_BYTES = 3_600_000
/** Largest raw image, in MB as shown to people. */
export const MAX_IMAGE_MB_LABEL = '3.5 MB'
/**
 * Page cap for PDFs. The API allows 600 pages on 1M-context models but 100 on
 * 200k-context models, and CLAUDE_MODEL_PARSE_RECEIPT can be pointed at either,
 * so use the smaller. No receipt is longer.
 */
export const MAX_PDF_PAGES = 100
/**
 * PDFs may be larger: the API accepts 32 MB per request (600 pages on 1M-context
 * models) and base64 adds ~37%, so 10 MB of PDF is ~13.7 MB on the wire.
 */
export const MAX_PDF_BYTES = 10 * 1024 * 1024

const TOO_LARGE_IMAGE_MESSAGE = `This photo is too big to scan (over ${MAX_IMAGE_MB_LABEL}). Try a smaller photo or a screenshot, or enter it yourself.`
const TOO_LARGE_PDF_MESSAGE = 'This PDF is too big or too long to scan (more than 100 pages, or a very large file). Try a smaller or shorter PDF, or enter it yourself.'

export type ReceiptMediaType = 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp' | 'application/pdf'

const EXT_TYPES: Record<string, ReceiptMediaType> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf',
}

/** Sniffs the real type from magic bytes; null when unrecognised. */
export function sniffMediaType(b: Uint8Array): ReceiptMediaType | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return 'image/gif'
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp'
  // %PDF may be preceded by a few junk bytes in the wild; accept within the first 1 KB.
  const head = String.fromCharCode(...b.subarray(0, Math.min(b.length, 1024)))
  if (head.includes('%PDF-')) return 'application/pdf'
  return null
}

/**
 * Decides the media type (magic bytes win over the declared type and the
 * extension) and enforces the size cap for it. Throws coded errors:
 * 'unsupported_type' (e.g. HEIC, which the client converts first) or 'too_large'.
 */
export function checkReceiptFile(bytes: Uint8Array, declaredType: string | null | undefined, path: string): ReceiptMediaType {
  const sniffed = sniffMediaType(bytes)
  let type: ReceiptMediaType | null = sniffed
  if (!type) {
    const ext = path.toLowerCase().split('.').pop() ?? ''
    const declared = (declaredType ?? '').toLowerCase()
    type = EXT_TYPES[ext] ?? (Object.values(EXT_TYPES).includes(declared as ReceiptMediaType) ? (declared as ReceiptMediaType) : null)
    // Unrecognised bytes with a supported-looking name: let the model try only
    // when nothing says otherwise; an empty file is never a receipt.
    if (type && bytes.length === 0) type = null
  }
  if (!type) throw new AiCallError('unsupported_type', `type ${declaredType ?? 'unknown'}`)
  const isPdf = type === 'application/pdf'
  const cap = isPdf ? MAX_PDF_BYTES : MAX_IMAGE_BYTES
  if (bytes.length > cap) {
    throw new AiCallError('too_large', `${bytes.length} bytes > ${cap}`, isPdf ? TOO_LARGE_PDF_MESSAGE : TOO_LARGE_IMAGE_MESSAGE)
  }
  if (isPdf) {
    const pages = readPdfPageCount(bytes)
    if (pages != null && pages > MAX_PDF_PAGES) throw new AiCallError('too_large', `${pages} pages > ${MAX_PDF_PAGES}`, TOO_LARGE_PDF_MESSAGE)
    if (pages == null && bytes.length > MAX_PDF_BYTES_UNKNOWN_PAGES) {
      throw new AiCallError('too_large', `${bytes.length} bytes, page count unreadable`, TOO_LARGE_PDF_MESSAGE)
    }
  }
  return type
}

/**
 * When the page count cannot be read from the file (page tree inside compressed object streams) a PDF this big is refused:
 * 4 MB is far more than any receipt and keeps one scan from costing dollars.
 */
export const MAX_PDF_BYTES_UNKNOWN_PAGES = 4 * 1024 * 1024

/**
 * Page count read from the file's own page tree: the `/Count` of the root `/Type /Pages` object (the one with no
 * `/Parent`), or the number of `/Type /Page` objects, whichever is larger (a file cannot hide pages by lying in one
 * place). Null when neither is visible, which happens when the page tree sits inside a compressed object stream.
 */
export function readPdfPageCount(bytes: Uint8Array): number | null {
  const text = new TextDecoder('latin1').decode(bytes)
  let best = 0
  let found = false
  for (const obj of text.split('endobj')) {
    if (!/\/Type\s*\/Pages(?![A-Za-z])/.test(obj) || /\/Parent\s+\d+/.test(obj)) continue
    const m = obj.match(/\/Count\s+(\d+)/)
    if (m) { best = Math.max(best, Number(m[1])); found = true }
  }
  const pageObjects = text.match(/\/Type\s*\/Page(?![A-Za-z])/g)
  if (pageObjects) { best = Math.max(best, pageObjects.length); found = true }
  return found ? best : null
}

/** Page count for the spend estimate: 0 when it cannot be read (see readPdfPageCount). */
export function countPdfPages(bytes: Uint8Array): number {
  return readPdfPageCount(bytes) ?? 0
}

/** Pages to hold money for. A PDF whose pages cannot be counted is judged by its size, 200 kB to a page (4 MB = 20 pages). */
export function pdfPagesForEstimate(bytes: Uint8Array): number {
  return readPdfPageCount(bytes) ?? Math.ceil(bytes.length / (200 * 1024))
}

/** Chunked base64 (avoids huge argument lists and quadratic string growth). */
export function toBase64(bytes: Uint8Array): string {
  const parts: string[] = []
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunk)))
  }
  return btoa(parts.join(''))
}

/** The reverse of toBase64, decoded a slice at a time so a 10 MB file never builds a 10-million-entry array. Throws on invalid base64. */
export function fromBase64(base64: string): Uint8Array {
  const slice = 0x10000 // characters per step; a multiple of 4 so each slice decodes on its own
  const out = new Uint8Array(Math.floor((base64.length * 3) / 4) - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0))
  let at = 0
  for (let i = 0; i < base64.length; i += slice) {
    const binary = atob(base64.slice(i, i + slice))
    for (let j = 0; j < binary.length; j++) out[at++] = binary.charCodeAt(j)
  }
  return at === out.length ? out : out.subarray(0, at)
}

/** Uploads live under the uploader's own folder (`<userId>/<file>`, src/lib/receiptUpload.ts). True only for such a path of that person: no other folder, no `..`, no leading slash. */
export function isOwnReceiptPath(path: string, userId: string): boolean {
  if (!userId || !path.startsWith(`${userId}/`) || path.length === userId.length + 1) return false
  const rest = path.slice(userId.length + 1)
  return !rest.split('/').some((seg) => seg === '..' || seg === '.' || seg === '')
}
