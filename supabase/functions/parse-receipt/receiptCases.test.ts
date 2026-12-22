// Canned-reply cases for the receipt pipeline: what the person sees for each kind of picture (no network, no spend).
import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1'
import { AiCallError } from '../_shared/aiError.ts'
import { BilledAiCallError, billedUsageOf } from '../_shared/anthropic.ts'
import type { AnthropicRequestOptions, AnthropicResponse } from '../_shared/anthropic.ts'
import type { ReceiptParseResult } from '../_shared/contracts/receiptParseResult.ts'
import { reconciliationNote } from '../_shared/receiptReconciliation.ts'
import { linesToReview, toLegacyShape } from './legacyShape.ts'
import { runReceiptPipeline } from './pipeline.ts'
import { buildReceiptRequest, COMPACT_INSTRUCTION, RECEIPT_MAX_TOKENS } from './receiptRequest.ts'

const FILE = { type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/jpeg', data: 'AAAA' } }

function line(n: number, name: string, price: number, extra: Partial<ReceiptParseResult['line_items'][0]> = {}): ReceiptParseResult['line_items'][0] {
  return { line_number: n, name_original: name, name_english: null, quantity: 1, unit_price: price, line_total: price, printed_field: 'both', discounts: [], ...extra }
}
function base(over: Partial<ReceiptParseResult>): ReceiptParseResult {
  return {
    document_kind: 'receipt', overall_confidence: 0.95, expense_category: 'food',
    vendor_name: 'Cafe', vendor_name_english: null, vendor_address: null, receipt_date: '2026-06-01', currency: 'GBP',
    line_items: [], tax: [], service_charge: null, tip: null, discounts: [], rounding_adjustment: null,
    subtotal: null, total: 0, confidence: [], notes: null, ...over,
  }
}
const reply = (r: ReceiptParseResult, usage = { input_tokens: 100, output_tokens: 50 }): AnthropicResponse => ({
  id: 'm', model: 'claude-sonnet-5-5', stop_reason: 'end_turn', usage, content: [{ type: 'text', text: JSON.stringify(r) }],
})
function fake(replies: Array<AnthropicResponse | Error>) {
  const seen: AnthropicRequestOptions[] = []
  const call = (o: AnthropicRequestOptions) => {
    seen.push(o)
    const n = replies.shift()!
    return n instanceof Error ? Promise.reject(n) : Promise.resolve(n)
  }
  return { seen, call: call as never }
}
const run = (replies: Array<AnthropicResponse | Error>) => {
  const f = fake(replies)
  return { f, p: runReceiptPipeline(FILE, { call: f.call }) }
}

Deno.test('request: 16,000 tokens, breakpoint on the file block (the repair reads it from the cache), no "never empty" rule', () => {
  const req = buildReceiptRequest(FILE)
  assertEquals(req.max_tokens, RECEIPT_MAX_TOKENS)
  assertEquals(RECEIPT_MAX_TOKENS, 16000)
  const content = req.messages[0].content as Array<{ type: string; cache_control?: unknown; text?: string }>
  assertEquals(content[0].cache_control, { type: 'ephemeral' })
  const sys = (req.system as Array<{ text: string }>)[0].text
  assert(!sys.includes('NEVER be an empty array'))
  assert(sys.includes('NEVER invent'))
  assert(sys.includes('document_kind'))
  const compact = buildReceiptRequest(FILE, { compact: true })
  assert(((compact.messages[0].content as Array<{ text?: string }>)[1].text ?? '').includes(COMPACT_INSTRUCTION))
})

Deno.test('not a receipt: plain refusal, one call, no repair, the charged call is carried out', async () => {
  const { f, p } = run([reply(base({ document_kind: 'not_a_receipt', total: 0, currency: 'XXX', overall_confidence: 0.1 }), { input_tokens: 700, output_tokens: 40 })])
  const err = await assertRejects(() => p, AiCallError)
  assertEquals([err.code, f.seen.length], ['unreadable', 1])
  assert(err.message.includes("doesn't look like a receipt"))
  assert(!/scanner/i.test(err.message))
  assertEquals(billedUsageOf(err)?.usage, { input_tokens: 700, output_tokens: 40 })
})

Deno.test('unreadable picture: coded unreadable, no repair call', async () => {
  const { f, p } = run([reply(base({ document_kind: 'unreadable', total: 0, overall_confidence: 0.05 }))])
  const err = await assertRejects(() => p, AiCallError)
  assertEquals([err.code, f.seen.length], ['unreadable', 1])
  assert(err instanceof BilledAiCallError)
})

Deno.test('two receipts in one photo: asks to scan them one at a time', async () => {
  const { f, p } = run([reply(base({ document_kind: 'unreadable', total: 0, notes: 'more than one receipt in the picture' }))])
  const err = await assertRejects(() => p, AiCallError)
  assert(err.message.includes('one at a time'))
  assertEquals(f.seen.length, 1)
})

Deno.test('partial receipt that cannot reconcile: kept, said plainly, lines to review, nothing adjusted', async () => {
  const partial = base({
    overall_confidence: 0.4, notes: 'the bottom of the receipt is cut off',
    line_items: [line(1, 'Pizza', 12), line(2, '[illegible]', 4, { confidence: 0.2 })], total: 30,
  })
  const { f, p } = run([reply(partial), reply(partial)])
  const r = await p
  assertEquals([r.reconciliation.reconciled, r.repairAttempted, r.repairAdopted, f.seen.length], [false, true, false, 2])
  assertEquals(r.parsed.total, 30) // the printed total is kept, never overwritten with the sum of lines
  const note = reconciliationNote(r.parsed, r.reconciliation)!
  assert(note.includes('16.00 GBP') && note.includes('30.00 GBP') && note.includes('14.00 GBP'), note)
  const legacy = toLegacyShape(r.parsed, r.reconciliation)
  assertEquals([legacy.total_matches, legacy.total, legacy.review_lines.includes(2), legacy.overall_confidence], [false, 30, true, 0.4])
  assertEquals(legacy.reconciliation_note, note)
})

Deno.test('a total with no readable items is said plainly', () => {
  const r = base({ line_items: [], total: 25 })
  const rec = { reconciled: false, hypothesis: 'printed_total_trusted' as const, explanation: '', computedSubtotalMinor: 0, computedTotalMinor: 2500, printedTotalMinor: 2500, lineReviewFlags: [], hasAmbiguousLines: false }
  assert(reconciliationNote(r, rec)!.includes('only read the total'))
})

Deno.test('receipt-level discount reconciles', async () => {
  const { p } = run([reply(base({ line_items: [line(1, 'Burger', 10), line(2, 'Fries', 10)], discounts: [{ label: 'Voucher', amount: 5 }], subtotal: 20, total: 15 }))])
  const r = await p
  assertEquals([r.reconciliation.reconciled, r.repairAttempted], [true, false])
})

Deno.test('automatic service charge plus a printed tip reconciles without a repair', async () => {
  const { p } = run([reply(base({
    line_items: [line(1, 'Steak', 25), line(2, 'Wine', 15)], service_charge: { amount: 4, percent: 10, auto: true }, tip: 3, subtotal: 40, total: 47,
  }))])
  const r = await p
  assertEquals([r.reconciliation.reconciled, r.reconciliation.hypothesis, r.repairAttempted], [true, 'printed_fields_as_is', false])
})

Deno.test('a suggested tip that is not in the total does not break the sum', async () => {
  const { p } = run([reply(base({ line_items: [line(1, 'Steak', 25), line(2, 'Wine', 15)], tip: 6, subtotal: 40, total: 40 }))])
  assertEquals((await p).reconciliation.reconciled, true)
})

Deno.test('Japan dual 8% / 10% tax is informational (already in the prices)', async () => {
  const jp = base({
    currency: 'JPY', line_items: [line(1, 'Bento', 1080), line(2, 'Beer', 1100)],
    tax: [{ label: '8%', rate: 0.08, amount: 80, inclusive: true }, { label: '10%', rate: 0.1, amount: 100, inclusive: true }], subtotal: 2180, total: 2180,
  })
  const { p } = run([reply(jp)])
  const r = await p
  assertEquals([r.reconciliation.reconciled, r.reconciliation.hypothesis], [true, 'printed_fields_as_is'])
  const legacy = toLegacyShape(r.parsed, r.reconciliation)
  assertEquals([legacy.vat_inclusive, legacy.tax_amount, legacy.line_items[0].total_amount], [true, 0, 1080])
})

Deno.test('zero-decimal currencies other than JPY and KRW (VND, CLP) are whole numbers throughout', async () => {
  for (const currency of ['VND', 'CLP']) {
    const r0 = base({
      currency, line_items: [line(1, 'Pho', 50000), line(2, 'Tea', 30001)],
      tax: [{ label: 'VAT', rate: 0.1, amount: 8000, inclusive: false }], subtotal: 80001, total: 88001,
    })
    const { p } = run([reply(r0)])
    const r = await p
    assertEquals(r.reconciliation.reconciled, true, currency)
    const legacy = toLegacyShape(r.parsed, r.reconciliation)
    for (const l of legacy.line_items) {
      assertEquals(Number.isInteger(l.tax_amount) && Number.isInteger(l.service_amount) && Number.isInteger(l.total_amount), true, `${currency} ${JSON.stringify(l)}`)
    }
  }
  // Two-decimal currency keeps pence.
  const gbp = toLegacyShape(base({ line_items: [line(1, 'A', 3.33), line(2, 'B', 3.33)], tax: [{ rate: 0.2, amount: 1.33, inclusive: false }], total: 7.99 }),
    { reconciled: true, hypothesis: 'printed_fields_as_is', explanation: '', computedSubtotalMinor: 666, computedTotalMinor: 799, printedTotalMinor: 799, lineReviewFlags: [], hasAmbiguousLines: false })
  assertEquals(gbp.line_items[0].tax_amount, 0.67)
})

Deno.test('category comes from the model, not from words in the item names', () => {
  const rec = { reconciled: true, hypothesis: 'all_inclusive' as const, explanation: '', computedSubtotalMinor: 0, computedTotalMinor: 0, printedTotalMinor: 0, lineReviewFlags: [], hasAmbiguousLines: false }
  const dinner = base({ expense_category: 'food', line_items: [line(1, 'Mushroom risotto', 14), line(2, 'Whisky', 8)], total: 22 })
  assertEquals(toLegacyShape(dinner, rec).expense_category, 'food')
  assertEquals(toLegacyShape(base({ expense_category: null, total: 1 }), rec).expense_category, 'other')
  assertEquals(toLegacyShape(base({ expense_category: 'transport', total: 1 }), rec).expense_category, 'transport')
})

Deno.test('lines to review: unsure, ambiguous, and everything when nothing reconciled', () => {
  const r = base({ line_items: [line(1, 'A', 1), line(2, 'B', 2, { confidence: 0.3 }), line(3, 'C', 3, { printed_field: 'ambiguous' })], total: 6 })
  const ok = { reconciled: true, hypothesis: 'all_inclusive' as const, explanation: '', computedSubtotalMinor: 600, computedTotalMinor: 600, printedTotalMinor: 600, lineReviewFlags: [], hasAmbiguousLines: true }
  assertEquals(linesToReview(r, ok), [2, 3])
  assertEquals(linesToReview(r, { ...ok, reconciled: false, lineReviewFlags: [1, 2, 3] }), [1, 2, 3])
})

function eightyLines(): ReceiptParseResult {
  const lines = Array.from({ length: 80 }, (_, i) => line(i + 1, `Item ${i + 1}`, 2))
  return base({ line_items: lines, subtotal: 160, total: 160 })
}
const cutOff = (output: number) => new BilledAiCallError(new AiCallError('unreadable', 'max_tokens: output was cut off'), { input_tokens: 6000, output_tokens: output }, 'claude-sonnet-5-5')

Deno.test('an 80-line receipt that fills the reply is asked again in compact form, and both calls are paid for', async () => {
  const { f, p } = run([cutOff(16000), reply(eightyLines(), { input_tokens: 6000, output_tokens: 5000 })])
  const r = await p
  assertEquals([r.compactRetry, r.parsed.line_items.length, r.reconciliation.reconciled, f.seen.length], [true, 80, true, 2])
  assertEquals([r.usage.input_tokens, r.usage.output_tokens], [12000, 21000])
  assert(((f.seen[1].messages[0].content as Array<{ text?: string }>)[1].text ?? '').includes(COMPACT_INSTRUCTION))
  assert(!((f.seen[0].messages[0].content as Array<{ text?: string }>)[1].text ?? '').includes(COMPACT_INSTRUCTION))
})

Deno.test('still too long in compact form: plain message, usage of both calls carried', async () => {
  const { f, p } = run([cutOff(16000), cutOff(16000)])
  const err = await assertRejects(() => p, AiCallError)
  assertEquals([err.code, f.seen.length], ['unreadable', 2])
  assert(err.message.includes('too long'))
  assertEquals(billedUsageOf(err)?.usage.output_tokens, 32000)
})

Deno.test('a failure that is not about length is not retried compact', async () => {
  const { f, p } = run([new AiCallError('busy')])
  await assertRejects(() => p, AiCallError)
  assertEquals(f.seen.length, 1)
})
