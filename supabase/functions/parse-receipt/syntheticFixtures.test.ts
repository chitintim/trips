import { assert, assertEquals } from 'jsr:@std/assert@1'
import { AiCallError } from '../_shared/aiError.ts'
import type { ReceiptParseResult } from '../_shared/contracts/receiptParseResult.ts'
import { reconcileReceipt } from '../_shared/receiptReconciliation.ts'
import { gradeCase, itemsOf, loadFixtureCases, renderCaseText, selfCheckCase } from './syntheticFixtures.ts'
import type { PipelineResult } from './pipeline.ts'

Deno.test('every synthetic receipt is arithmetically consistent and the set covers the 11 hard picture types', async () => {
  const cases = await loadFixtureCases()
  const ids = new Set(cases.map((c) => c.id))
  assertEquals(ids.size, cases.length)
  for (const c of cases) assertEquals(selfCheckCase(c), [], c.id)
  for (const need of ['not-a-receipt-menu', 'handwritten', 'two-receipts-one-photo', 'supermarket-80', 'e-receipt-ride', 'multi-page-invoice', 'rotated-cropped-total', 'discount-lines', 'service-and-tip', 'japan-dual-tax', 'vietnam-no-decimals']) {
    assert(ids.has(need), need)
  }
  assertEquals(itemsOf(cases.find((c) => c.id === 'supermarket-80')!).length, 80)
  assert(renderCaseText(cases.find((c) => c.id === 'japan-dual-tax')!).includes('TOTAL  870 JPY'))
})

function fixtureAsResult(id: string, cases: Awaited<ReturnType<typeof loadFixtureCases>>): PipelineResult {
  const c = cases.find((x) => x.id === id)!
  const cur = c.currency!
  const parsed: ReceiptParseResult = {
    document_kind: 'receipt', overall_confidence: 0.95, expense_category: (c.expected.category as ReceiptParseResult['expense_category']) ?? 'other',
    vendor_name: c.vendor ?? null, receipt_date: c.date ?? null, currency: cur,
    line_items: itemsOf(c).map((it, i) => ({ line_number: i + 1, name_original: it.name, quantity: 1, unit_price: it.amount, line_total: it.amount, printed_field: 'both' as const, discounts: [] })),
    tax: (c.adjustments ?? []).filter((a) => a.included).map((a) => ({ label: a.label, amount: a.amount, inclusive: true })),
    service_charge: null, tip: null,
    discounts: (c.adjustments ?? []).filter((a) => a.amount < 0).map((a) => ({ label: a.label, amount: -a.amount })),
    rounding_adjustment: null, subtotal: null, total: c.total!, confidence: [], notes: null,
  }
  const add = (c.adjustments ?? []).filter((a) => a.amount > 0 && !a.included)
  if (add.length) parsed.service_charge = { amount: add[0].amount, auto: true }
  if (add.length > 1) parsed.tip = add[1].amount
  return { parsed, reconciliation: reconcileReceipt(parsed), repairAttempted: false, repairAdopted: false, compactRetry: false, usage: { input_tokens: 1, output_tokens: 1 }, model: 'm' }
}

Deno.test('a perfect reading of each text receipt passes its own grading (the grader and the reconciliation agree with the fixtures)', async () => {
  const cases = await loadFixtureCases()
  for (const id of ['discount-lines', 'service-and-tip', 'japan-dual-tax', 'vietnam-no-decimals', 'chile-no-decimals', 'supermarket-80', 'multi-page-invoice']) {
    const c = cases.find((x) => x.id === id)!
    assertEquals(gradeCase(c, { result: fixtureAsResult(id, cases) }), [], id)
  }
})

Deno.test('grading catches a wrong total, a wrong currency, a missing refusal and an invented line', async () => {
  const cases = await loadFixtureCases()
  const c = cases.find((x) => x.id === 'discount-lines')!
  const r = fixtureAsResult('discount-lines', cases)
  r.parsed.total = 80
  r.parsed.currency = 'EUR'
  assert(gradeCase(c, { result: r }).length >= 2)
  const menu = cases.find((x) => x.id === 'not-a-receipt-menu')!
  assert(gradeCase(menu, { result: r })[0].includes('expected the coded error'))
  assertEquals(gradeCase(menu, { error: new AiCallError('unreadable', 'x', "This doesn't look like a receipt.") }), [])
  assert(gradeCase(menu, { error: new AiCallError('unreadable', 'x', 'The scanner is busy') }).length === 1)
  const partial = cases.find((x) => x.id === 'partial-cut-off')!
  const p = fixtureAsResult('discount-lines', cases)
  p.parsed.line_items = [{ line_number: 1, name_original: 'Invented dessert', quantity: 1, unit_price: 1, line_total: 1, printed_field: 'both', discounts: [] }]
  assert(gradeCase({ ...partial, expected: { document_kind: 'receipt', never_invent_lines: true }, rawText: 'x', items: [{ name: 'Burger', amount: 12 }] }, { result: p }).some((f) => f.includes('not on the receipt')))
})
