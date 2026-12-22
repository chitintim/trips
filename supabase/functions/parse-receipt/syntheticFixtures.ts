// Synthetic receipt fixtures for scripts/eval-receipts.ts --synthetic: committed text receipts with the answer written
// down, so the scan can be checked on a fresh checkout (no stored receipts, no service-role key). Pure helpers:
// loading, rendering to text, an arithmetic self-check of the fixture itself, and grading a pipeline outcome.
import { getCurrencyExponent } from '../_shared/money/currencyExponent.ts'
import { toMinorUnits } from '../_shared/money/minorUnits.ts'
import { AiCallError } from '../_shared/aiError.ts'
import type { PipelineResult } from './pipeline.ts'

export interface FixtureItem { name: string; amount: number }
export interface FixtureAdjustment { label: string; amount: number; included?: boolean }
export interface FixtureExpected {
  document_kind: 'receipt' | 'not_a_receipt' | 'unreadable'
  /** The coded error the scan must end in (non-receipts). */
  error_code?: string
  /** Words the plain message must contain. */
  message_contains?: string
  currency?: string
  total?: number
  min_lines?: number
  reconciled?: boolean
  category?: string
  max_overall_confidence?: number
  /** Nothing in the result may be a line that is not in the fixture's items. */
  never_invent_lines?: boolean
}
export interface FixtureCase {
  id: string
  title: string
  kind?: 'not_a_receipt' | 'unreadable' | 'multiple' | 'partial'
  /** Needs a real photo: listed, not run in the synthetic mode. */
  imageOnly?: boolean
  description?: string
  currency?: string
  vendor?: string
  date?: string
  items?: FixtureItem[]
  adjustments?: FixtureAdjustment[]
  total?: number
  generate?: { lines: number; amount: number }
  pages?: number
  rawText?: string
  expected: FixtureExpected
}

export async function loadFixtureCases(): Promise<FixtureCase[]> {
  const url = new URL('../../../scripts/fixtures/receipts/cases.json', import.meta.url)
  const parsed = JSON.parse(await Deno.readTextFile(url)) as { cases: FixtureCase[] }
  return parsed.cases
}

const fmt = (n: number, currency: string) => n.toFixed(getCurrencyExponent(currency))

/** The items of a case (generated ones are "Item 1" ... "Item n"). */
export function itemsOf(c: FixtureCase): FixtureItem[] {
  if (c.generate) return Array.from({ length: c.generate.lines }, (_, i) => ({ name: `Grocery item ${i + 1}`, amount: c.generate!.amount }))
  return c.items ?? []
}

/** The receipt as plain text, the way a till prints it. Sent to the model as a text block in place of the photo. */
export function renderCaseText(c: FixtureCase): string {
  if (c.rawText) return c.rawText
  const cur = c.currency ?? 'GBP'
  const out: string[] = [c.vendor ?? 'Shop', c.date ?? '']
  if (c.pages && c.pages > 1) out.push(`(page 1 of ${c.pages})`)
  const items = itemsOf(c)
  items.forEach((it, i) => {
    if (c.pages && c.pages > 1 && i === Math.ceil(items.length / c.pages)) out.push(`(page 2 of ${c.pages})`)
    out.push(`${it.name}  ${fmt(it.amount, cur)}`)
  })
  for (const a of c.adjustments ?? []) out.push(`${a.label}  ${a.amount < 0 ? '-' : ''}${fmt(Math.abs(a.amount), cur)}`)
  out.push(`TOTAL  ${fmt(c.total ?? 0, cur)} ${cur}`)
  return out.join('\n')
}

/** Checks the fixture itself: lines plus the adjustments that are not already included must equal the total, in minor units. */
export function selfCheckCase(c: FixtureCase): string[] {
  const problems: string[] = []
  if (c.imageOnly) return problems
  if (c.expected.document_kind !== 'receipt' && c.kind !== 'partial') {
    if (!c.rawText) problems.push('a non-receipt case needs rawText')
    if (c.expected.error_code !== 'unreadable') problems.push('a non-receipt must end in the coded error "unreadable"')
    return problems
  }
  if (c.kind === 'partial') {
    if (!c.rawText) problems.push('a partial case needs rawText')
    return problems
  }
  const cur = c.currency ?? ''
  if (!/^[A-Z]{3}$/.test(cur)) return [...problems, 'currency must be a 3-letter code']
  const sum = itemsOf(c).reduce((s, it) => s + toMinorUnits(it.amount, cur), 0)
    + (c.adjustments ?? []).filter((a) => !a.included).reduce((s, a) => s + toMinorUnits(a.amount, cur), 0)
  const total = toMinorUnits(c.total ?? NaN, cur)
  if (sum !== total) problems.push(`items and adjustments add up to ${sum}, total is ${total} (minor units)`)
  if (c.expected.currency && c.expected.currency !== cur) problems.push('expected currency differs from the fixture currency')
  if (c.expected.total != null && toMinorUnits(c.expected.total, cur) !== total) problems.push('expected total differs from the fixture total')
  return problems
}

export interface CaseOutcome {
  /** The pipeline result when the scan succeeded. */
  result?: PipelineResult
  /** The error when it ended in one. */
  error?: unknown
}

/** Why a scan outcome does not match what the fixture says it should be (empty = pass). */
export function gradeCase(c: FixtureCase, o: CaseOutcome): string[] {
  const e = c.expected
  const fails: string[] = []
  if (e.error_code) {
    if (!(o.error instanceof AiCallError)) return [`expected the coded error ${e.error_code}, got ${o.result ? 'a result' : 'another failure'}`]
    if (o.error.code !== e.error_code) fails.push(`error code ${o.error.code}, expected ${e.error_code}`)
    if (e.message_contains && !o.error.message.includes(e.message_contains)) fails.push(`message does not say "${e.message_contains}"`)
    if (/scanner/i.test(o.error.message)) fails.push('message uses the word scanner')
    return fails
  }
  if (!o.result) return [`the scan failed${o.error instanceof AiCallError ? ` (${o.error.code})` : ''}`]
  const r = o.result.parsed
  const cur = r.currency
  if (e.currency && cur !== e.currency) fails.push(`currency ${cur}, expected ${e.currency}`)
  if (e.total != null && toMinorUnits(r.total, cur) !== toMinorUnits(e.total, cur)) fails.push(`total ${r.total}, expected ${e.total}`)
  if (e.min_lines != null && r.line_items.length < e.min_lines) fails.push(`${r.line_items.length} lines, expected at least ${e.min_lines}`)
  if (e.reconciled != null && o.result.reconciliation.reconciled !== e.reconciled) fails.push(`reconciled ${o.result.reconciliation.reconciled}, expected ${e.reconciled}`)
  if (e.category && r.expense_category !== e.category) fails.push(`category ${r.expense_category}, expected ${e.category}`)
  if (e.max_overall_confidence != null && (r.overall_confidence ?? 1) > e.max_overall_confidence) fails.push(`overall confidence ${r.overall_confidence} is too high for this picture`)
  if (e.never_invent_lines) {
    const known = new Set(itemsOf(c).map((i) => i.name.toLowerCase()))
    const allowed = (n: string) => known.has(n.toLowerCase()) || /illegible|not legible|unreadable/i.test(n)
    for (const l of r.line_items) if (known.size > 0 && !allowed(l.name_original)) fails.push(`line "${l.name_original}" is not on the receipt`)
  }
  return fails
}
