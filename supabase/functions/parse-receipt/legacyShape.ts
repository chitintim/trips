// Maps the v2 ReceiptParseResult + reconciliation into the flat shape the current front end reads (src/lib/receiptParsing.ts).
// Pure: no Deno, no network, so it is unit-tested (legacyShape.test.ts).
import { getCurrencyExponent } from '../_shared/money/currencyExponent.ts'
import { reconciliationNote, type ReconciliationResult } from '../_shared/receiptReconciliation.ts'
import { type ReceiptParseResult } from '../_shared/contracts/receiptParseResult.ts'

export interface LegacyLineItem {
  line_number: number
  name_original: string
  name_english?: string
  quantity: number
  unit_price: number
  line_discount_amount?: number
  line_discount_percent?: number
  subtotal: number
  tax_amount: number
  service_amount: number
  total_amount: number
}

export interface LegacyReceiptData {
  vendor_name: string
  vendor_location?: string
  receipt_date?: string
  currency: string
  expense_category: string
  vat_inclusive: boolean
  subtotal: number
  total: number
  tax_percent?: number
  tax_amount?: number
  service_charge_percent?: number
  service_charge_amount?: number
  discount_amount?: number
  discount_percent?: number
  line_items: LegacyLineItem[]
  total_matches: boolean
  calculation_notes?: string
  // v2 additions (extend, don't break -- old frontend ignores unknown fields)
  /** Plain words for the person when the items do not add up to the total (absent when they do). */
  reconciliation_note?: string
  /** 0-1: how sure the model is it read the whole receipt (absent when it did not say). */
  overall_confidence?: number
  /** line_number of every line to check against the photo (unsure, ambiguous, or nothing reconciled). */
  review_lines: number[]
  v2: {
    receipt: ReceiptParseResult
    reconciliation: ReconciliationResult
  }
}

/** Lines the person should check against the photo: the model was unsure of them, or could not tell unit price from line total. */
export function linesToReview(receipt: ReceiptParseResult, reconciliation: ReconciliationResult): number[] {
  const flagged = new Set<number>()
  for (const l of receipt.line_items) {
    if (l.printed_field === 'ambiguous' || (l.confidence != null && l.confidence < 0.7)) flagged.add(l.line_number)
  }
  if (!reconciliation.reconciled) for (const n of reconciliation.lineReviewFlags) flagged.add(n)
  return [...flagged].sort((x, y) => x - y)
}

/** Maps the v2 ReceiptParseResult + reconciliation result into the legacy flat shape the current frontend expects. */
export function toLegacyShape(receipt: ReceiptParseResult, reconciliation: ReconciliationResult): LegacyReceiptData {
  const exponent = getCurrencyExponent(receipt.currency)
  const scale = 10 ** exponent
  const roundMoney = (n: number) => Math.round(n * scale) / scale
  const inclusiveTax = receipt.tax.filter((t) => t.inclusive)
  const exclusiveTax = receipt.tax.filter((t) => !t.inclusive)
  const vatInclusive = inclusiveTax.length > 0 && exclusiveTax.length === 0

  const totalExclusiveTax = exclusiveTax.reduce((sum, t) => sum + t.amount, 0)
  const totalExclusiveTaxRate = exclusiveTax.length > 0 && exclusiveTax[0].rate != null ? exclusiveTax[0].rate : undefined

  const lineItemsTotal = receipt.line_items.length > 0
    ? receipt.line_items.reduce((sum, l) => sum + l.line_total, 0)
    : 0

  const legacyLineItems: LegacyLineItem[] = receipt.line_items.map((l) => {
    const lineDiscountAmount = l.discounts.reduce((s, d) => s + (d.amount ?? 0), 0) || undefined
    const lineDiscountPercent = l.discounts.find((d) => d.percent != null)?.percent ?? undefined
    // Proportional share of tax/service, matching v1's distribution convention.
    const share = lineItemsTotal > 0 ? l.line_total / lineItemsTotal : 0
    const taxAmount = vatInclusive ? 0 : totalExclusiveTax * share
    const serviceAmount = receipt.service_charge?.amount
      ? receipt.service_charge.amount * share
      : receipt.service_charge?.percent
        ? (l.line_total * receipt.service_charge.percent) / 100
        : 0
    return {
      line_number: l.line_number,
      name_original: l.name_original,
      name_english: l.name_english ?? undefined,
      quantity: l.quantity,
      unit_price: l.unit_price,
      line_discount_amount: lineDiscountAmount,
      line_discount_percent: lineDiscountPercent,
      subtotal: l.line_total,
      tax_amount: roundMoney(taxAmount),
      service_amount: roundMoney(serviceAmount),
      total_amount: roundMoney(l.line_total + taxAmount + serviceAmount),
    }
  })

  return {
    vendor_name: receipt.vendor_name ?? 'Unknown vendor',
    vendor_location: receipt.vendor_address ?? undefined,
    receipt_date: receipt.receipt_date ?? undefined,
    currency: receipt.currency,
    expense_category: receipt.expense_category ?? 'other',
    vat_inclusive: vatInclusive,
    subtotal: receipt.subtotal ?? lineItemsTotal,
    total: receipt.total,
    tax_percent: totalExclusiveTaxRate != null ? totalExclusiveTaxRate * 100 : (vatInclusive ? 0 : undefined),
    tax_amount: vatInclusive ? 0 : totalExclusiveTax,
    service_charge_percent: receipt.service_charge?.percent ?? undefined,
    service_charge_amount: receipt.service_charge?.amount ?? undefined,
    discount_amount: receipt.discounts.reduce((s, d) => s + (d.amount ?? 0), 0) || undefined,
    discount_percent: receipt.discounts.find((d) => d.percent != null)?.percent ?? undefined,
    line_items: legacyLineItems,
    total_matches: reconciliation.reconciled,
    calculation_notes: reconciliation.reconciled
      ? receipt.notes ?? undefined
      : `${reconciliationNote(receipt, reconciliation)}${receipt.notes ? ` ${receipt.notes}` : ''}`,
    reconciliation_note: reconciliationNote(receipt, reconciliation) ?? undefined,
    overall_confidence: receipt.overall_confidence ?? undefined,
    review_lines: linesToReview(receipt, reconciliation),
    v2: { receipt, reconciliation },
  }
}

