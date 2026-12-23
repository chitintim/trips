/**
 * The last line of defence before an itemised save (`itemizedCurrencyProblem`) must refuse no save the app can make: random item drafts, as typed and after
 * "keep the numbers" into another currency. The same drafts check that conversion: one total everywhere, and no line rounded away.
 */
import { describe, expect, it } from 'vitest'
import { toMinorUnits, fromMinorUnits } from '../../../lib/money'
import { itemizedCurrencyProblem } from './readCurrency'
import { heldMinor, convertRounded } from './heldMoney'
import { buildSaveLines, computeDraftLines, convertItems, draftTotalMinor, emptyItemizedDraft, validateDraftLines, type ItemizedDraft } from '../itemized/itemizedState'

const CODES = ['GBP', 'EUR', 'JPY', 'KRW', 'CHF', 'KWD', 'BHD', 'OMR', 'HUF', 'USD']
const DRAFTS = 100_000

/** A small seeded generator, so a failure can be repeated. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function draftFrom(rand: () => number): ItemizedDraft {
  const int = (n: number) => Math.floor(rand() * n)
  const currency = CODES[int(CODES.length)]
  const size = [50, 500, 20_000, 2_000_000][int(4)]
  const percent = () => (rand() < 0.6 ? { mode: 'none' as const, percent: 0 } : { mode: rand() < 0.8 ? ('added_on_top' as const) : ('included' as const), percent: [5, 8, 10, 12.5, 20, 7.25][int(6)] })
  const some = () => (rand() < 0.7 ? undefined : int(size))
  const lines = Array.from({ length: 1 + int(6) }, (_, i) => {
    const total = heldMinor(rand() < 0.05 ? 0 : 1 + int(size), currency)
    const unit = heldMinor(1 + int(size), currency)
    return { lineNumber: i + 1, nameOriginal: `item ${i}`, nameEnglish: '', quantity: String(1 + int(3)), unitPrice: unit.text, unit, lineTotal: total.text, total, printedField: 'both' as const }
  })
  return {
    ...emptyItemizedDraft(currency),
    lineItems: lines,
    adjustments: { tax: percent(), service: percent(), tipMinor: some() ?? 0, discountMinor: rand() < 0.2 ? int(size / 4) : 0 },
    flatTaxMinor: some(),
    flatServiceMinor: some(),
    roundingMinor: rand() < 0.2 ? int(5) - 2 : undefined,
  }
}

/** Can the screen save these? (What Save is disabled for.) */
const saveable = (d: ItemizedDraft) => validateDraftLines(d).length === 0 && draftTotalMinor(d) > 0 && computeDraftLines(d).every((l) => l.totalMinor >= 0)

const params = (d: ItemizedDraft) => {
  const { lines, totalMinor } = buildSaveLines(d)
  return { currency: d.currency, totalMajor: fromMinorUnits(totalMinor, d.currency), lineItems: lines }
}
const form = (currency: string) => ({ amount: '', currency, splitMode: 'equal' as const, splitEntries: [], participantIds: [] })

describe('the guard before an itemised save', () => {
  it(`refuses none of ${DRAFTS} random drafts, before or after a change of currency`, () => {
    const rand = random(20261223)
    let checked = 0
    let converted = 0
    let blocked = 0
    let rounded = 0
    while (checked < DRAFTS) {
      const draft = draftFrom(rand)
      if (!saveable(draft)) continue
      checked++
      expect(itemizedCurrencyProblem(form(draft.currency), params(draft))).toBeNull()

      const to = CODES[Math.floor(rand() * CODES.length)]
      const next = convertItems(draft, to)
      if (next.blocked) {
        blocked++
        continue
      }
      converted++
      // The preview, the items screen and the saved payload come to one total: the old one, in the new currency.
      const total = draftTotalMinor(next.draft)
      expect(total).toBe(convertRounded(draftTotalMinor(draft), draft.currency, to))
      const save = params(next.draft)
      expect(toMinorUnits(save.totalMajor, to)).toBe(total)
      expect(itemizedCurrencyProblem(form(to), save)).toBeNull()
      computeDraftLines(next.draft).forEach((l, i) => {
        if (computeDraftLines(draft)[i].totalMinor > 0) expect(l.totalMinor).toBeGreaterThan(0)
      })
      // Anything that is not the same number is listed.
      const same = draft.lineItems.every((l, i) => fromMinorUnits(l.total!.minor!, draft.currency) === fromMinorUnits(next.draft.lineItems[i].total!.minor!, to))
      if (!same) expect(next.changes.length).toBeGreaterThan(0)
      if (next.changes.length > 0) rounded++
    }
    expect([converted + blocked, converted > DRAFTS / 2, rounded > 1000, blocked > 100]).toEqual([DRAFTS, true, true, true])
  }, 300_000)
})
