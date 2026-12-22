/**
 * ReceiptParseResult: the structured-output schema for parse-receipt v2
 * (plan §10). Passed to Claude as a JSON schema for structured outputs and
 * used to validate the response before it's trusted.
 *
 * Design notes (see plan §10 for rationale):
 * - line_items carry BOTH qty/unit_price/line_total AND `printed_field`
 *   indicating which of {unit_price, line_total} was actually printed on
 *   the receipt -- this structurally solves the JP 単価/金額 ambiguity
 *   instead of relying on prompt heuristics.
 * - tax is an array (not flat columns) to handle VAT-inclusive Europe,
 *   US add-on tax, and Japan's dual 8%/10% receipts in one shape.
 * - Reconciliation (sum-of-lines vs subtotal, subtotal+adjustments vs total)
 *   happens in code, not the model -- this schema only describes shape.
 */
import { z } from 'npm:zod@3'
import { CurrencyCodeSchema, DateOnlySchema, ConfidenceSchema, blanksToNull, dropBlanks, isRecord } from './common.ts'

export const LineItemDiscountSchema = z.object({
  amount: z.number().nullable().optional(),
  percent: z.number().min(0).max(100).nullable().optional(),
  reason: z.string().nullable().optional(),
})

export const LineItemSchema = z.object({
  line_number: z.number().int().min(1),
  name_original: z.string(),
  name_english: z.string().nullable().optional(),
  quantity: z.number().positive(),
  unit_price: z.number(),
  line_total: z.number(),
  /**
   * Which of unit_price/line_total was actually printed on the receipt;
   * the other is derived (quantity * unit_price, or line_total / quantity).
   * 'both' when both were printed and agree; 'ambiguous' when the model
   * could not tell (should route to the repair re-prompt / user review).
   */
  printed_field: z.enum(['unit_price', 'line_total', 'both', 'ambiguous']),
  discounts: z.array(LineItemDiscountSchema).default([]),
  confidence: ConfidenceSchema.optional(),
})

export const TaxLineSchema = z.object({
  label: z.string().optional(),
  rate: z.number().min(0).max(1).nullable().optional(), // e.g. 0.08 for 8%
  amount: z.number(),
  /** true = tax already included in the printed line/subtotal totals (EU VAT-style) */
  inclusive: z.boolean(),
})

export const ServiceChargeSchema = z.object({
  amount: z.number().nullable().optional(),
  percent: z.number().min(0).max(100).nullable().optional(),
  auto: z.boolean().describe('true if mandatory/auto-added, false if voluntary/optional'),
})

export const ReceiptDiscountSchema = z.object({
  label: z.string().optional(),
  amount: z.number().nullable().optional(),
  percent: z.number().min(0).max(100).nullable().optional(),
})

export const ReceiptFieldConfidenceSchema = z.object({
  field: z.string(),
  confidence: ConfidenceSchema,
  note: z.string().optional(),
})

/** What the picture is. Anything but 'receipt' is refused as unreadable before any repair call. */
export const DocumentKindSchema = z.enum(['receipt', 'not_a_receipt', 'unreadable'])

/** The expense categories the editor offers; the model picks one (no guessing from words in code). */
export const ReceiptCategorySchema = z.enum(['food', 'accommodation', 'transport', 'activities', 'equipment', 'other'])

export const ReceiptParseResultSchema = z.object({
  /** Absent in older replies and fixtures: those are receipts. */
  document_kind: DocumentKindSchema.optional(),
  /** How sure the model is that it read the whole receipt correctly (0-1); null when it did not say. */
  overall_confidence: ConfidenceSchema.nullable().optional(),
  /** The model's category for the whole receipt. */
  expense_category: ReceiptCategorySchema.nullable().optional(),
  vendor_name: z.string().nullable(),
  vendor_name_english: z.string().nullable().optional(),
  vendor_address: z.string().nullable().optional(),
  receipt_date: DateOnlySchema.nullable(),
  currency: CurrencyCodeSchema,
  line_items: z.array(LineItemSchema),
  tax: z.array(TaxLineSchema).default([]),
  service_charge: ServiceChargeSchema.nullable().optional(),
  tip: z.number().nullable().optional(),
  discounts: z.array(ReceiptDiscountSchema).default([]),
  rounding_adjustment: z.number().nullable().optional(),
  subtotal: z.number().nullable(),
  total: z.number(),
  confidence: z.array(ReceiptFieldConfidenceSchema).default([]),
  notes: z.string().nullable().optional(),
})

export type LineItem = z.infer<typeof LineItemSchema>
export type TaxLine = z.infer<typeof TaxLineSchema>
export type ServiceCharge = z.infer<typeof ServiceChargeSchema>
export type ReceiptParseResult = z.infer<typeof ReceiptParseResultSchema>

/**
 * Hand-written JSON Schema for Claude's structured output `output_config: {format: {type: "json_schema"}}`.
 * It is the WIRE shape, not the contract: text the model cannot see is "" (see fromWireReceipt), and only numbers
 * that may be missing are optional, listed after the required properties. Kept in step with the Zod schema above
 * by hand; _shared/apiSchemas.test.ts checks the API's rules (no minimum/maximum, closed objects, and the limits
 * of 24 optional properties and 16 unions per request).
 */
const TEXT = { type: 'string' } as const
const NUMBER = { type: 'number' } as const

export const ReceiptParseResultJsonSchema = {
  name: 'ReceiptParseResult',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: [
      'vendor_name',
      'vendor_name_english',
      'vendor_address',
      'receipt_date',
      'currency',
      'line_items',
      'tax',
      'discounts',
      'subtotal',
      'total',
      'confidence',
      'notes',
    ],
    properties: {
      vendor_name: TEXT,
      vendor_name_english: TEXT,
      vendor_address: TEXT,
      receipt_date: { type: 'string', pattern: '^(\\d{4}-\\d{2}-\\d{2})?$' },
      currency: { type: 'string', pattern: '^[A-Z]{3}$' },
      line_items: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['line_number', 'name_original', 'name_english', 'quantity', 'unit_price', 'line_total', 'printed_field', 'discounts'],
          properties: {
            line_number: { type: 'integer' },
            name_original: TEXT,
            name_english: TEXT,
            quantity: NUMBER,
            unit_price: NUMBER,
            line_total: NUMBER,
            printed_field: { type: 'string', enum: ['unit_price', 'line_total', 'both', 'ambiguous'] },
            discounts: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['reason'],
                properties: { reason: TEXT, amount: NUMBER, percent: NUMBER },
              },
            },
            confidence: NUMBER,
          },
        },
      },
      tax: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['label', 'amount', 'inclusive'],
          properties: { label: TEXT, amount: NUMBER, inclusive: { type: 'boolean' }, rate: NUMBER },
        },
      },
      discounts: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['label'],
          properties: { label: TEXT, amount: NUMBER, percent: NUMBER },
        },
      },
      subtotal: { type: ['number', 'null'] },
      total: NUMBER,
      confidence: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['field', 'confidence', 'note'],
          properties: { field: TEXT, confidence: NUMBER, note: TEXT },
        },
      },
      notes: TEXT,
      service_charge: {
        type: 'object',
        additionalProperties: false,
        required: ['auto'],
        properties: { auto: { type: 'boolean' }, amount: NUMBER, percent: NUMBER },
      },
      tip: NUMBER,
      rounding_adjustment: NUMBER,
    },
  },
} as const

/**
 * What the model says about the WHOLE receipt (its kind, how sure it is, its category) travels as entries of the
 * `confidence` array, not as properties of their own: the output schema must stay no bigger than the one proven to
 * compile on the API (a bigger one is refused, 400 "The compiled grammar is too large", and every scan fails).
 */
export const WHOLE_RECEIPT_FIELDS = { document_kind: 'document_kind', overall_confidence: 'overall', expense_category: 'expense_category' } as const

/** Takes those entries out of `confidence` and puts them where the contract has them. A property already there wins. */
function liftWholeReceiptEntries(receipt: Record<string, unknown>): void {
  if (Array.isArray(receipt.confidence)) {
    receipt.confidence = receipt.confidence.filter((entry) => {
      if (!isRecord(entry)) return true
      const word = typeof entry.note === 'string' ? entry.note.trim().toLowerCase() : ''
      if (entry.field === WHOLE_RECEIPT_FIELDS.document_kind) {
        if (DocumentKindSchema.safeParse(word).success) receipt.document_kind ??= word
      } else if (entry.field === WHOLE_RECEIPT_FIELDS.expense_category) {
        if (ReceiptCategorySchema.safeParse(word).success) receipt.expense_category ??= word
      } else if (entry.field === WHOLE_RECEIPT_FIELDS.overall_confidence) {
        if (ConfidenceSchema.safeParse(entry.confidence).success) receipt.overall_confidence ??= entry.confidence
      } else return true
      return false
    })
  }
  // The prompt's answer for "not a receipt" (no currency, no total, no lines), in case the kind was left out.
  if (receipt.document_kind === undefined && receipt.currency === 'XXX' && receipt.total === 0) receipt.document_kind = 'not_a_receipt'
  // "Did not say" is null in the contract, never a missing key.
  receipt.overall_confidence ??= null
  receipt.expense_category ??= null
}

/** The model's JSON (wire shape) as the input of ReceiptParseResultSchema. Validates nothing itself. */
export function fromWireReceipt(raw: unknown): unknown {
  const receipt = blanksToNull(raw, ['vendor_name', 'vendor_name_english', 'vendor_address', 'receipt_date', 'notes'])
  if (!isRecord(receipt)) return receipt
  liftWholeReceiptEntries(receipt)
  const each = (list: unknown, fn: (item: unknown) => unknown) => (Array.isArray(list) ? list.map(fn) : list)
  if ('line_items' in receipt) {
    receipt.line_items = each(receipt.line_items, (item) => {
      const line = blanksToNull(item, ['name_english'])
      if (isRecord(line) && 'discounts' in line) line.discounts = each(line.discounts, (d) => blanksToNull(d, ['reason']))
      return line
    })
  }
  if ('tax' in receipt) receipt.tax = each(receipt.tax, (t) => dropBlanks(t, ['label']))
  if ('discounts' in receipt) receipt.discounts = each(receipt.discounts, (d) => dropBlanks(d, ['label']))
  if ('confidence' in receipt) receipt.confidence = each(receipt.confidence, (c) => dropBlanks(c, ['note']))
  return receipt
}
