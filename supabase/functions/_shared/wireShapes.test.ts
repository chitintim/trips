// The model answers in the wire shape (text it cannot see is ""); these check that it becomes the contract shape,
// that the contract still refuses what it refused before, and that the two have the same fields.
import { assert, assertEquals } from 'jsr:@std/assert@1'
import { fromWireAction, ProposedActionJsonSchema, ProposedActionSchema } from './contracts/aiProposal.ts'
import { fromWireIngest, IngestResultSchema } from './contracts/ingestResult.ts'
import { fromWireReceipt, ReceiptParseResultJsonSchema, ReceiptParseResultSchema } from './contracts/receiptParseResult.ts'

const ID = '11111111-1111-4111-8111-111111111111'

const wireReceipt = {
  vendor_name: 'Alp Cafe',
  vendor_name_english: '',
  vendor_address: '',
  receipt_date: '',
  currency: 'EUR',
  line_items: [{ line_number: 1, name_original: 'Soup', name_english: '', quantity: 2, unit_price: 6, line_total: 12, printed_field: 'both', discounts: [{ reason: '', amount: 1 }] }],
  tax: [{ label: '', amount: 1.09, inclusive: true }],
  discounts: [{ label: '', amount: 2 }],
  subtotal: null,
  total: 12,
  confidence: [{ field: 'total', confidence: 0.9, note: '' }],
  notes: '',
}

Deno.test('receipt: blanks become null or absent and the contract accepts the result', () => {
  const r = ReceiptParseResultSchema.parse(fromWireReceipt(wireReceipt))
  assertEquals([r.receipt_date, r.vendor_address, r.notes, r.subtotal], [null, null, null, null])
  assertEquals(r.line_items[0].name_english, null)
  assertEquals(r.line_items[0].discounts[0].reason, null)
  assert(!('label' in r.tax[0]) && !('note' in r.confidence[0]))
  assertEquals([r.overall_confidence, r.expense_category], [null, null])
  for (const k of ['document_kind', 'overall_confidence', 'expense_category']) assert((ReceiptParseResultJsonSchema.schema.required as readonly string[]).includes(k), k)
})

Deno.test('receipt: the contract is as strict as before', () => {
  for (const bad of [{ currency: '' }, { receipt_date: '5 Jan' }, { total: '12' }, { line_items: [{ ...wireReceipt.line_items[0], quantity: 0 }] }, { confidence: [{ field: 'x', confidence: 2, note: '' }] }]) {
    assert(!ReceiptParseResultSchema.safeParse(fromWireReceipt({ ...wireReceipt, ...bad })).success, JSON.stringify(bad))
  }
  assert(!ReceiptParseResultSchema.safeParse(fromWireReceipt(null)).success)
})

Deno.test('ingest: each of the four kinds goes from wire to contract', () => {
  const parse = (result: unknown) => IngestResultSchema.parse(fromWireIngest({ result }))
  const b = parse({ classification: 'booking', booking: { title: 'Hotel', vendor: '', confirmation_ref: 'AB1', currency: '', booking_date: '', cancellation_deadline: '', place_name: '', place_url: '', notes: '', amount: 10 } })
  assert(b.classification === 'booking')
  assertEquals([b.booking.vendor, b.booking.currency, b.booking.place_url, b.booking.amount], [null, null, null, 10])
  const o = parse({ classification: 'option', option: { title: 'Chalet', description: '', currency: '', place_name: '', place_url: '', image_url: '' } })
  assert(o.classification === 'option' && o.option.image_url === null)
  const e = parse({ classification: 'event', event: { title: 'Dinner', description: '', event_date: '2027-01-02', start_time: '20:00', end_time: '', place_name: '', place_url: '' } })
  assert(e.classification === 'event' && e.event.end_time === null)
  const r = parse({ classification: 'receipt', receipt: wireReceipt })
  assert(r.classification === 'receipt' && r.receipt.total === 12)
  assert(!IngestResultSchema.safeParse(fromWireIngest({ result: { classification: 'event', event: { title: 'x', event_date: '' } } })).success)
  assert(!IngestResultSchema.safeParse(fromWireIngest({})).success)
})

Deno.test('actions: blank fields are "not given", and required ones are still required', () => {
  const update = ProposedActionSchema.parse(fromWireAction({ type: 'update_option', idempotency_key: 'k', option_id: ID, title: '', description: 'Short.', currency: '', metadata_patch: { proposed_date: '', proposed_start_time: '', pricing: { variants: [] } } }))
  assertEquals(update, { type: 'update_option', idempotency_key: 'k', option_id: ID, description: 'Short.' })
  const priced = ProposedActionSchema.parse(fromWireAction({ type: 'update_option', idempotency_key: 'k', option_id: ID, title: '', description: '', currency: '', metadata_patch: { proposed_date: '', proposed_start_time: '', pricing: { per_day: 30, variants: [{ label: 'Blue', flat: 5 }] } } }))
  assert(priced.type === 'update_option')
  assertEquals(priced.metadata_patch, { pricing: { per_day: 30, variants: [{ label: 'Blue', flat: 5 }] } })
  const expense = { type: 'create_expense_draft', idempotency_key: 'k', trip_id: ID, description: 'Fuel', amount: 3, currency: 'EUR', paid_by: '', payment_date: '', participant_ids: [] }
  assert(ProposedActionSchema.safeParse(fromWireAction(expense)).success)
  assert(!ProposedActionSchema.safeParse(fromWireAction({ ...expense, description: '' })).success)
  assert(!ProposedActionSchema.safeParse(fromWireAction({ type: 'move_option', idempotency_key: 'k', option_id: ID, to_section_id: '' })).success)
})

const keys = (o: object) => Object.keys(o).sort()

Deno.test('the wire schemas have the same fields as the contracts', () => {
  const branches = ProposedActionJsonSchema.anyOf as unknown as Array<{ properties: Record<string, { const?: string }> }>
  assertEquals(branches.length, ProposedActionSchema.options.length)
  for (const option of ProposedActionSchema.options) {
    const type = option.shape.type.value
    const branch = branches.find((b) => b.properties.type.const === type)
    assert(branch, `no wire branch for ${type}`)
    assertEquals(keys(branch.properties), keys(option.shape), type)
  }
  assertEquals(keys(ReceiptParseResultJsonSchema.schema.properties), keys(ReceiptParseResultSchema.shape))
})
