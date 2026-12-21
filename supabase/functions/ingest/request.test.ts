// What ingest accepts, before anything is spent: sizes, shapes, file types, and the budget estimate.
import { assertEquals } from 'jsr:@std/assert@1'
import { AiCallError } from '../_shared/aiError.ts'
import { ValidationError } from '../_shared/errors.ts'
import { fromBase64, toBase64 } from '../parse-receipt/fileType.ts'
import { ingestEstimateUsd, MAX_FILE_BASE64_CHARS, MAX_TEXT_CHARS, parseIngestRequest } from './request.ts'

const TRIP = '10000000-0000-4000-8000-000000000001'
const JPEG = toBase64(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]))
const PNG = toBase64(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]))
const PDF = toBase64(new TextEncoder().encode('%PDF-1.4\n1 0 obj\n<< /Type /Page >>\nendobj\n2 0 obj\n<< /Type /Page >>\nendobj\n'))
const codeOf = (fn: () => unknown) => { try { fn() } catch (e) { return e instanceof AiCallError ? e.code : e instanceof ValidationError ? 'validation' : 'other' } return 'none' }

Deno.test('a valid text, link, image and pdf request is accepted', () => {
  assertEquals(parseIngestRequest({ trip_id: TRIP, text: 'hello' }).text, 'hello')
  assertEquals(parseIngestRequest({ trip_id: TRIP, url: ' https://example.com/x ' }).url, 'https://example.com/x')
  assertEquals(parseIngestRequest({ trip_id: TRIP, image_base64: JPEG, image_media_type: 'image/jpeg' }).file?.mediaType, 'image/jpeg')
  assertEquals(parseIngestRequest({ trip_id: TRIP, image_base64: PNG }).file?.mediaType, 'image/png') // type found from the bytes when none is declared
  assertEquals(parseIngestRequest({ trip_id: TRIP, image_base64: PDF, image_media_type: 'application/pdf' }).file?.mediaType, 'application/pdf')
  assertEquals(parseIngestRequest({ trip_id: TRIP, image_base64: PNG, image_media_type: 'image/jpeg' }).file?.mediaType, 'image/png') // the bytes win over a wrong label
})

Deno.test('missing or malformed input is a plain validation error', () => {
  for (const b of [null, undefined, 'x', [], {}, { trip_id: 'nope', text: 'x' }, { trip_id: TRIP }, { trip_id: TRIP, text: '   ' }, { trip_id: TRIP, text: 5 }]) assertEquals(codeOf(() => parseIngestRequest(b)), 'validation', JSON.stringify(b))
})

Deno.test('size caps: text 50,000 characters, link 2,048, file base64 and per-type bytes', () => {
  parseIngestRequest({ trip_id: TRIP, text: 'a'.repeat(MAX_TEXT_CHARS) })
  assertEquals(codeOf(() => parseIngestRequest({ trip_id: TRIP, text: 'a'.repeat(MAX_TEXT_CHARS + 1) })), 'too_large')
  assertEquals(codeOf(() => parseIngestRequest({ trip_id: TRIP, url: 'https://e.com/' + 'a'.repeat(2100) })), 'too_large')
  assertEquals(codeOf(() => parseIngestRequest({ trip_id: TRIP, image_base64: 'A'.repeat(MAX_FILE_BASE64_CHARS + 4), image_media_type: 'image/jpeg' })), 'too_large')
  const bigImage = toBase64(new Uint8Array([0xff, 0xd8, 0xff, ...new Uint8Array(3_700_000)]))
  assertEquals(codeOf(() => parseIngestRequest({ trip_id: TRIP, image_base64: bigImage, image_media_type: 'image/jpeg' })), 'too_large')
})

Deno.test('file types: HEIC and unknown types are refused, junk and non-base64 are unreadable', () => {
  assertEquals(codeOf(() => parseIngestRequest({ trip_id: TRIP, image_base64: JPEG, image_media_type: 'image/heic' })), 'unsupported_type')
  assertEquals(codeOf(() => parseIngestRequest({ trip_id: TRIP, image_base64: JPEG, image_media_type: 'text/html' })), 'unsupported_type')
  assertEquals(codeOf(() => parseIngestRequest({ trip_id: TRIP, image_base64: toBase64(new Uint8Array([1, 2, 3, 4, 5])), image_media_type: 'image/jpeg' })), 'unsupported_type') // not a real image
  assertEquals(codeOf(() => parseIngestRequest({ trip_id: TRIP, image_base64: '<script>alert(1)</script>', image_media_type: 'image/jpeg' })), 'unreadable')
})

Deno.test('the budget estimate: 0.05 flat, 0.05 a page for a PDF, never over the 0.50 daily feature cap', () => {
  assertEquals(ingestEstimateUsd(null, 0), 0.05)
  assertEquals(ingestEstimateUsd({ base64: '', bytes: new Uint8Array(), mediaType: 'image/png', pages: null }, 0), 0.05)
  const pdf = { base64: '', bytes: new Uint8Array(), mediaType: 'application/pdf' as const, pages: null }
  assertEquals([ingestEstimateUsd(pdf, 0), ingestEstimateUsd(pdf, 1), ingestEstimateUsd(pdf, 4), ingestEstimateUsd(pdf, 100)], [0.05, 0.05, 0.2, 0.5])
})

Deno.test('a large PDF is decoded once into bytes the page count can reuse', () => {
  const header = new TextEncoder().encode('%PDF-1.4\n')
  const page = new TextEncoder().encode('<< /Type /Page >>\n')
  const bytes = new Uint8Array(header.length + page.length * 2 + 3_000_000)
  bytes.set(header, 0); bytes.set(page, header.length); bytes.set(page, header.length + page.length)
  const input = parseIngestRequest({ trip_id: TRIP, image_base64: toBase64(bytes), image_media_type: 'application/pdf' })
  assertEquals(input.file?.bytes.length, bytes.length)
  assertEquals(input.file?.bytes.slice(0, 8), header.slice(0, 8))
  assertEquals(fromBase64(toBase64(new Uint8Array([1, 2, 3, 4, 5]))), new Uint8Array([1, 2, 3, 4, 5]))
  assertEquals(fromBase64(toBase64(new Uint8Array([1, 2]))), new Uint8Array([1, 2]))
})
