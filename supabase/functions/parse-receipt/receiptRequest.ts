// Request builder for the receipt parse: the system prompt, the structured-
// output schema and the per-pass messages. Shared by the edge function and by
// scripts/eval-receipts.ts so the eval exercises the real request.

import {
  MODEL_PARSE_RECEIPT,
  type AnthropicContentBlock,
  type AnthropicRequestOptions,
  type CallControl,
  type ClaudeEffort,
} from '../_shared/anthropic.ts'
import { ReceiptParseResultJsonSchema, WHOLE_RECEIPT_FIELDS, type ReceiptParseResult } from '../_shared/contracts/receiptParseResult.ts'

/**
 * Typical output is ~3k tokens (incl. low-effort thinking); a 24-line receipt fits in 8k but an 80-line supermarket or
 * group-dinner receipt does not, so the ceiling is 16,000 and every call streams (createMessageStreamed). A reply that
 * still hits it is asked again in the compact form (see COMPACT_INSTRUCTION in the pipeline).
 */
export const RECEIPT_MAX_TOKENS = 16000
/** Extraction, not deliberation. Sweep low/medium in scripts/eval-receipts.ts. */
export const RECEIPT_EFFORT: ClaudeEffort = 'low'

export const RECEIPT_SYSTEM_PROMPT = `You are an expert receipt-parsing assistant. You will be shown an image (or PDF) of a purchase receipt and must extract every piece of structured information from it, precisely, into the ReceiptParseResult JSON schema you have been given as your required output format.

CORE PRINCIPLES

0. First decide the document kind: "receipt" (a till receipt, itemised bill, card slip, or emailed invoice for a purchase), "not_a_receipt" (a menu, a selfie or scenery, a bank or payment screenshot with no purchase, a ticket, a document of another kind), or "unreadable" (a receipt so blurred, dark, cut off or small that you cannot read the total). When it is not "receipt", return empty line_items, total 0 and currency "XXX", give a low overall confidence, and say why in notes. Never make up a receipt.
1. Extract EVERY line item that is actually legible. Do not summarize or omit legible items, including small ones. NEVER invent an item name, price or quantity: if you cannot read a line, leave it out or give it a low \`confidence\` with \`name_original\` exactly as much as you can read (for example "[illegible]"), never a plausible guess. If you can read the total but none of the items, return a single line item named "[items not legible]" with that total and a low confidence, and say so in notes. Only one receipt may be extracted: if the picture shows two or more separate receipts, extract none of them: answer the document kind "unreadable" and say "more than one receipt" in notes. If the receipt is cut off (partial: the top, the bottom or the total is missing), extract what is visible, give an overall confidence of 0.5 or less, set total to the printed total if visible and otherwise to the sum of the legible lines, and say which part is missing in notes. A multi-page PDF is one receipt: read every page and do not count a repeated subtotal twice. A rotated, curled or handwritten receipt is read the same way; lower the confidence of anything you are unsure of.
2. For each line item, determine whether the printed number next to the quantity is a UNIT PRICE or a LINE TOTAL, and record which in \`printed_field\`:
   - If a receipt shows "2x ¥900" and the line reads ¥1800, the printed number is more likely the line total already reflecting quantity -- but you must reason from context. Cross-check: if summing the numbers-as-shown for all lines gets you close to the printed subtotal, they are line totals; if summing (quantity * number-as-shown) gets you close to the printed subtotal, they are unit prices.
   - If you cannot tell with confidence, set printed_field to "ambiguous" rather than guessing.
   - If both a unit price AND a line total are printed and they agree (unit_price * quantity == line_total), set printed_field to "both".
3. Translate non-English item names into \`name_english\` while preserving \`name_original\` exactly as printed (including diacritics/non-Latin scripts).
4. Extract EVERY tax line as a separate entry in the \`tax\` array with its rate (as a decimal, e.g. 0.08 for 8%) and whether it is already included in the displayed prices (\`inclusive: true\`) or an additional charge on top (\`inclusive: false\`). Japanese receipts often show a dual 8%/10% breakdown (8%対象／10%対象) -- these are informational breakdowns of tax ALREADY INCLUDED in the displayed prices; set inclusive: true for each. European VAT/TVA/MwSt/IVA lines are almost always inclusive: true (prices already include VAT by law). US sales tax and similar add-on taxes are inclusive: false.
4b. A discount line (a negative amount, "OFF", a voucher or loyalty line) goes in \`discounts\` as a positive amount; a discount that belongs to one item goes under that item's \`discounts\` and its \`line_total\` is the price AFTER the discount. A tip line goes in \`tip\`. Do not put tax, service, tip or discounts in \`line_items\`.
5. Extract the service charge (if any) as a single object noting whether it is automatic/mandatory (\`auto: true\`) or a voluntary suggestion (\`auto: false\`), and its amount or percent as printed.
6. Extract any discounts (loyalty, voucher, promotional) at the receipt level in \`discounts\`, and any item-specific discounts nested under that line item's \`discounts\`.
7. Extract a \`rounding_adjustment\` if the receipt shows cash-rounding (common in countries without 1-cent/1-yen coins in circulation, or JPY consumption-tax rounding).
8. Record your confidence (0-1) for uncertain fields in the \`confidence\` array, and use \`notes\` for anything unusual you noticed. The \`confidence\` array ALWAYS starts with these three entries about the whole receipt: {"field":"document_kind","confidence":1,"note":"<the document kind from 0>"}; {"field":"overall","confidence":<0-1, how sure you are that you read the WHOLE receipt, total included, correctly; 0.9+ for a clear, complete receipt>,"note":""}; {"field":"expense_category","confidence":1,"note":"<category>"}. The category is the one best for the whole receipt: food (restaurants, cafes, bars, groceries, takeaway), accommodation, transport (taxi, train, fuel, parking, flights), activities (tickets, tours, lessons, passes), equipment (gear, rentals, shop goods) or other. Judge by what was bought, not by letters inside words.
9. Do NOT perform any arithmetic reconciliation yourself, and do NOT adjust any number you read from the receipt to make totals match -- report exactly what is printed, even if it looks internally inconsistent. A separate verification pass handles reconciliation.
10. The currency must be a 3-letter ISO 4217 code inferred from symbols/context (¥ + Japanese text -> JPY, € -> EUR, £ -> GBP, $ + US context -> USD, etc).
11. \`receipt_date\` must be YYYY-MM-DD, or an empty string if no date is visible.
12. For any text the receipt does not show (vendor address, an English name, a note), write an empty string; for a number it does not show (a tip, a service charge, a rounding adjustment, a percentage), leave the property out. \`subtotal\` is null when none is printed. Never write 0 or a guess instead.
13. If the receipt is a PDF (e.g. an emailed invoice), read it the same way as an image.

Return ONLY the structured ReceiptParseResult -- no prose commentary outside the schema.`

const USER_INSTRUCTION = 'Extract this receipt into the ReceiptParseResult schema.'

/** Appended when a reply was cut off at the output ceiling: the same receipt, written shorter. */
export const COMPACT_INSTRUCTION =
  'Your previous reply was cut off because it was too long. Extract the same receipt again in compact form: write an empty string for name_english and notes, keep only the three whole-receipt entries in the confidence array, return an empty discounts list for a line whose discount is also in the totals, and keep name_original short (at most 40 characters). Do not leave out any legible line, and keep every amount exactly as printed.'

/** The first pass as the model would have written it: the whole-receipt values go back into \`confidence\`. */
function asReplayed(receipt: ReceiptParseResult): unknown {
  const { document_kind, overall_confidence, expense_category, confidence, ...rest } = receipt
  return {
    ...rest,
    confidence: [
      { field: WHOLE_RECEIPT_FIELDS.document_kind, confidence: 1, note: document_kind ?? 'receipt' },
      ...(overall_confidence == null ? [] : [{ field: WHOLE_RECEIPT_FIELDS.overall_confidence, confidence: overall_confidence, note: '' }]),
      ...(expense_category == null ? [] : [{ field: WHOLE_RECEIPT_FIELDS.expense_category, confidence: 1, note: expense_category }]),
      ...confidence,
    ],
  }
}

export interface ReceiptRequestConfig {
  model?: string
  effort?: ClaudeEffort
  repair?: { previousReceipt: ReceiptParseResult; repairPrompt: string }
  control?: CallControl
  /** The first reply hit the output ceiling: ask for the short form. */
  compact?: boolean
}

/**
 * Builds the request for one pass. `cache_control` is on the system block only
 * (not on the file: a cache write costs 25% more on EVERY scan and only a
 * repair or compact pass would read it back); no padding is added: the prompt
 * is well over the 512-token minimum of the 5.5 generation.
 */
export function buildReceiptRequest(fileBlock: AnthropicContentBlock, cfg: ReceiptRequestConfig = {}): AnthropicRequestOptions {
  const first = {
    role: 'user' as const,
    content: [fileBlock, { type: 'text' as const, text: cfg.compact ? `${USER_INSTRUCTION}\n\n${COMPACT_INSTRUCTION}` : USER_INSTRUCTION }],
  }
  const messages = cfg.repair
    ? [
        first,
        { role: 'assistant' as const, content: JSON.stringify(asReplayed(cfg.repair.previousReceipt)) },
        { role: 'user' as const, content: cfg.repair.repairPrompt },
      ]
    : [first]

  return {
    ...cfg.control,
    model: cfg.model ?? MODEL_PARSE_RECEIPT,
    max_tokens: RECEIPT_MAX_TOKENS,
    system: [{ type: 'text', text: RECEIPT_SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
    messages,
    output_config: {
      effort: cfg.effort ?? RECEIPT_EFFORT,
      format: { type: 'json_schema', schema: ReceiptParseResultJsonSchema.schema as Record<string, unknown> },
    },
  }
}
