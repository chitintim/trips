/** The words of "somebody else changed this": the two display faults, the cards that must tell two copies apart, and money that reads back as itself. */
import { describe, expect, it } from 'vitest'
import { formatMoneyMinor, fromMinorUnits, toMinorUnits } from '../../../lib/money'
import { parseMoneyInput } from '../../../lib/money/parseMoneyInput'
import { CURRENCY_LIST } from '../lib/currencyList'
import { canonicalText } from './heldMoney'
import { rebase, type Rebased } from './rebase'
import { openingDraft } from './editorState'
import { emptyWizardDraft, type ExpenseWizardDraft } from './wizardState'
import { plainName } from './plainName'
import { savedBy } from './savedBy'
import { summaryLines } from './saveCheck'
import type { ItemizedDraft } from '../itemized/itemizedState'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'

const expense = (patch: Record<string, unknown> = {}) =>
  ({
    id: 'e', description: 'Dinner', vendor_name: null, amount: 900, currency: 'JPY', payment_date: '2026-03-02', category: 'food', participant_ids: null, receipt_url: null, paid_by: 'a',
    splits: [], claims: [], rate_source: null, fx_rate: null, fx_rate_date: null, base_currency_amount: null, updated_at: 't',
    line_items: [{ id: 'l1', line_number: 1, name_original: 'Dessert', name_english: null, quantity: 1, unit_price: 900, subtotal: 900, tax_amount: 0, service_amount: 0, total_amount: 900 }],
    ...patch,
  }) as unknown as ExpenseWithDetails
const form = (e: ExpenseWithDetails) =>
  openingDraft({ editing: e, blank: emptyWizardDraft({ today: '2026-03-02', baseCurrency: 'GBP', currentUserId: 'a', allParticipantIds: ['a', 'b'] }), defaultTagged: ['a', 'b'], parsed: null, receipt: null, receiptPath: null, active: ['a', 'b'] })
const items = (d: ExpenseWizardDraft, change: (i: ItemizedDraft) => ItemizedDraft): ExpenseWizardDraft => ({ ...d, items: change(d.items!) })
const names: Record<string, string> = { a: 'Alex', b: 'Siobhán ❄️' }
const run = (mine: (d: ExpenseWizardDraft) => ExpenseWizardDraft, theirs: (d: ExpenseWizardDraft) => ExpenseWizardDraft, row = expense()): Rebased => {
  const base = form(row)
  return rebase(base, mine(base), theirs(base), {}, (id) => names[id] ?? id)
}
const tip = (minor: number) => (d: ExpenseWizardDraft) => items(d, (i) => ({ ...i, adjustments: { ...i.adjustments, tipMinor: minor } }))
const cards = (r: Rebased) => r.conflicts.map((c) => [JSON.stringify([c.their.value, c.their.lines]), JSON.stringify([c.mine.value, c.mine.lines])])

describe('amounts on the cards', () => {
  it('a ¥300 tip is ¥300, not ¥3', () => {
    const r = run(tip(300), tip(500))
    expect(r.conflicts[0].mine.value).toBe('Tip ¥300')
    expect(r.conflicts[0].their.value).toBe('Tip ¥500')
    expect(r.conflicts[0].before).toBe('no tip')
    expect(JSON.stringify(r.rows)).not.toContain('¥3"')
  })

  it.each([
    ['quantity', (q: string) => (d: ExpenseWizardDraft) => items(d, (i) => ({ ...i, lineItems: i.lineItems.map((l) => ({ ...l, quantity: q })) })), '2', '3'],
    ['tax', (q: string) => (d: ExpenseWizardDraft) => items(d, (i) => ({ ...i, flatTaxMinor: Number(q) })), '10', '20'],
    ['service', (q: string) => (d: ExpenseWizardDraft) => items(d, (i) => ({ ...i, adjustments: { ...i.adjustments, service: { mode: 'added_on_top' as const, percent: Number(q) } } })), '10', '12'],
    ['rounding', (q: string) => (d: ExpenseWizardDraft) => items(d, (i) => ({ ...i, roundingMinor: Number(q) })), '-1', '1'],
  ])('two copies that differ only in %s never read the same', (_what, change, a, b) => {
    const r = run(change(a), change(b))
    expect(r.conflicts.length).toBeGreaterThan(0)
    for (const [theirs, mine] of cards(r)) expect(theirs).not.toBe(mine)
  })

  it('what is formatted reads back as itself, in every currency', () => {
    let n = 7
    const next = () => (n = (n * 48271) % 2147483647)
    for (const { code } of CURRENCY_LIST) {
      for (let k = 0; k < 40; k++) {
        const minor = k < 4 ? k + 1 : next() % 90_000_000
        const shown = formatMoneyMinor(minor, code).replace(/[^\d.]/g, '').replace(/^\./, '')
        expect(toMinorUnits(Number(shown), code), `${code} ${minor} shown as ${formatMoneyMinor(minor, code)}`).toBe(minor)
        const read = parseMoneyInput(canonicalText(minor, code), code)
        expect(read.ok && read.minor, `${code} ${minor} in the box`).toBe(minor)
        expect(fromMinorUnits(minor, code)).toBe(Number(canonicalText(minor, code)))
      }
    }
  })
})

describe('the words around them', () => {
  it('dates are written out, names lose their emoji, and a thing both changed is not a second time a row', () => {
    const r = run(
      (d) => ({ ...d, paymentDate: '2026-03-04', paidBy: 'b' }),
      (d) => ({ ...d, paymentDate: '2026-03-05', paidBy: 'b', description: 'Lunch' }),
    )
    expect(JSON.stringify([r.conflicts.map((c) => [c.before, c.mine, c.their]), r.rows])).not.toMatch(/\d{4}-\d{2}-\d{2}|❄/)
    expect(r.conflicts.map((c) => [c.thing, c.before, c.their.value, c.mine.value])).toEqual([['the date', '2 Mar 2026', '5 Mar 2026', '4 Mar 2026']])
    expect(r.rows.map((x) => [x.id, x.name, x.text])).toEqual([
      ['description', 'What it was for', 'was Dinner, now Lunch'],
      ['paymentDate', 'Date', 'was 2 Mar 2026, now 5 Mar 2026'],
      ['paidBy', 'Who paid', 'was Alex, now Siobhán'],
    ])
    expect(plainName('❄️')).toBe('❄️')
  })

  it('a line they deleted and I changed', () => {
    const r = run(
      (d) => items(d, (i) => ({ ...i, lineItems: i.lineItems.map((l) => ({ ...l, lineTotal: '1100', total: { ...l.total!, text: '1100', minor: 1100 } })) })),
      (d) => items(d, (i) => ({ ...i, lineItems: [] })),
    )
    expect(r.conflicts[0]).toMatchObject({ thing: 'Dessert', before: '¥900', their: { value: 'Leave Dessert out', deleted: true }, mine: { value: 'Dessert ¥1,100' } })
    expect(r.rows[0].text).toBe('Deleted. It was ¥900')
  })

  it('who saved it, and when: from the history, or "Someone else"', () => {
    const at = (actor: string, time: string) => ({ id: time, expense_id: 'e', trip_id: 't', actor, action: 'update' as const, before: null, after: null, at: time })
    const input = { since: '2026-12-03T17:00:00Z', me: 'a', nameOf: (id: string) => names[id] ?? id, zone: 'Europe/London' }
    expect(savedBy(undefined, input)).toEqual({ line: 'Someone else saved a change while you were editing.', whose: 'someone else' })
    expect(savedBy([at('a', '2026-12-03T17:01:00Z'), at('b', '2026-12-03T16:00:00Z')], input).whose).toBe('someone else')
    expect(savedBy([at('b', '2026-12-03T17:04:00Z')], input)).toEqual({ line: 'Siobhán saved a change on 3 Dec 2026, 17:04.', whose: 'Siobhán' })
    expect(savedBy([at('b', '2026-12-03T17:04:00Z'), at('c', '2026-12-03T17:06:00Z')], input)).toEqual({ line: 'Siobhán and c saved changes. The last was on 3 Dec 2026, 17:06.', whose: 'others' })
  })

  it('what happens to the expense, in at most two lines', () => {
    const at = { was: 18900, wasCurrency: 'GBP', now: 24000, currency: 'GBP', sharesMoved: true, rateMoves: false }
    expect(summaryLines(at)).toEqual(['The total goes from £189.00 to £240.00.'])
    expect(summaryLines({ ...at, currency: 'JPY', now: 8800 })).toEqual(['The expense goes from £189.00 to ¥8,800.'])
    expect(summaryLines({ ...at, now: 18900 })).toEqual(['The total stays £189.00. How it is shared changes.'])
    expect(summaryLines({ ...at, now: 18900, sharesMoved: false, rateMoves: true })).toEqual(['The total stays £189.00. The exchange rate changes.'])
    expect(summaryLines({ ...at, rateMoves: true })).toEqual(['The total goes from £189.00 to £240.00.', 'The exchange rate changes too.'])
    expect(summaryLines({ ...at, rateMoves: true, payer: { from: 'Alex', to: 'Bo' } })).toEqual(['The total goes from £189.00 to £240.00.', 'Bo paid, not Alex.'])
  })
})
