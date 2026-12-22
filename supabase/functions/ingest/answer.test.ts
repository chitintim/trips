// The request ingest sends for a shared photo and PDF, and what it makes of the answer. No network.
import { assert, assertEquals, assertThrows } from 'jsr:@std/assert@1'
import { AiCallError } from '../_shared/aiError.ts'
import { buildMessageBody } from '../_shared/anthropic.ts'
import { toBase64 } from '../parse-receipt/fileType.ts'
import { readIngestAnswer, stageProposal } from './answer.ts'
import { buildIngestContent } from './content.ts'
import { buildIngestRequest } from './modelRequest.ts'
import { ingestEstimateUsd, parseIngestRequest } from './request.ts'

const TRIP = '10000000-0000-4000-8000-000000000001'
const PNG = toBase64(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]))
const PDF = toBase64(new TextEncoder().encode('%PDF-1.4\n1 0 obj\n<< /Type /Page >>\nendobj\n'))

function request(b64: string, type: string) {
  const { file, url, text } = parseIngestRequest({ trip_id: TRIP, image_base64: b64, image_media_type: type })
  const built = buildIngestContent({ file, url, text, pageText: null })
  const r = buildIngestRequest(built.content)
  return { ...built, file, body: buildMessageBody(r, r.model!) as Record<string, unknown> }
}

Deno.test('a shared photo: one image block, then the instruction, and no output format', () => {
  const { body, content } = request(PNG, 'image/png')
  assertEquals(content.map((c) => c.type), ['image', 'text'])
  assertEquals(content[0], { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } })
  assertEquals(body.messages, [{ role: 'user', content }])
  assertEquals(body.output_config, { effort: 'low' })
  assertEquals(Object.keys(body).sort(), ['max_tokens', 'messages', 'model', 'output_config', 'system'])
  assert((body.system as Array<{ text: string }>)[0].text.includes('<json_schema>'))
})

Deno.test('a PDF: a document block, with money held by its pages', () => {
  const { body, content, pdfPages, file } = request(PDF, 'application/pdf')
  assertEquals(content.map((c) => c.type), ['document', 'text'])
  assertEquals(content[0], { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: PDF } })
  assertEquals(body.output_config, { effort: 'low' })
  assertEquals([pdfPages, ingestEstimateUsd(file, pdfPages)], [1, 0.05])
  // Pages that cannot be counted are judged by size, not taken as none.
  const hidden = { base64: '', bytes: new Uint8Array(2 * 1024 * 1024), mediaType: 'application/pdf' as const, pages: null }
  assertEquals(buildIngestContent({ file: hidden, url: null, text: null, pageText: null }).pdfPages, 11)
})

const answer = (result: unknown) => '```json\n' + JSON.stringify({ result }) + '\n```'
const RECEIPT = {
  vendor_name: 'ラーメン', vendor_name_english: 'Ramen', vendor_address: '', receipt_date: '2027-01-05', currency: 'JPY',
  line_items: [{ line_number: 1, name_original: 'ラーメン', name_english: 'Ramen', quantity: 2, unit_price: 900, line_total: 1800, printed_field: 'both', discounts: [] }],
  tax: [], discounts: [], subtotal: null, total: 1800, confidence: [], notes: '',
}

Deno.test('a receipt read from a picture becomes an expense draft', () => {
  const result = readIngestAnswer(answer({ classification: 'receipt', receipt: RECEIPT }))
  const [a] = stageProposal(result, TRIP, 'Shared photo or file').actions
  assert(a.type === 'create_expense_draft')
  assertEquals([a.description, a.amount, a.currency, a.payment_date], ['Ramen', 1800, 'JPY', '2027-01-05'])
})

Deno.test('a booking confirmation and an event (with a loose time) are staged; over-long titles are cut', () => {
  const booking = readIngestAnswer(answer({ classification: 'booking', booking: { title: 'x'.repeat(300), vendor: '', confirmation_ref: 'AB1', currency: '', booking_date: '', cancellation_deadline: '', place_name: '', place_url: '', notes: '' } }))
  const [b] = stageProposal(booking, TRIP, 'Shared photo or file').actions
  assert(b.type === 'create_booking_draft')
  assertEquals([b.title.length, b.currency, b.booking_date], [200, null, null])
  const event = readIngestAnswer(answer({ classification: 'event', event: { title: 'Dinner', description: '', event_date: '2027-01-05', start_time: '7pm', end_time: 'late', place_name: '', place_url: '' } }))
  const [e] = stageProposal(event, TRIP, 'Shared photo or file').actions
  assert(e.type === 'create_event')
  assertEquals([e.start_time, e.end_time], ['19:00', null])
})

Deno.test('an unreadable answer, or one with nothing to add, is a plain "unreadable" and never a server error', () => {
  for (const text of ['I cannot read this picture.', '{"result":{"classification":"menu"}}', '{}']) {
    assertEquals(assertThrows(() => readIngestAnswer(text), AiCallError).code, 'unreadable', text)
  }
  const blank = readIngestAnswer(answer({ classification: 'receipt', receipt: { ...RECEIPT, line_items: [], total: 0, currency: 'XXX' } }))
  assertEquals(assertThrows(() => stageProposal(blank, TRIP, 'x'), AiCallError).code, 'unreadable')
})
