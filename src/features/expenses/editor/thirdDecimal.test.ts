/** A third decimal is refused in words in every amount box: money columns are numeric(10,2) (review 143 item 9 as corrected). */
import { describe, expect, it } from 'vitest'
import { moneyBack } from './moneyBack'
import { adjustmentProblems, answerAdjustment, emptyItemizedDraft, setLineAmount, setPrintedTotal, validateDraftLines } from '../itemized/itemizedState'

const WORDS = 'KWD amounts can be saved with at most 2 decimal places.'

describe('a third decimal', () => {
  it('money that came back', () => {
    expect(moneyBack(10, '1.234', 'KWD')).toEqual({ refusal: WORDS })
    expect(moneyBack(10, '1.230', 'KWD')).toMatchObject({ amount: '8.77' })
  })
  it.each(['unitPrice', 'lineTotal'] as const)("an item's %s", (field) => {
    const draft = setLineAmount(emptyItemizedDraft('KWD'), 1, field, '1.234')
    expect(validateDraftLines(draft).find((p) => p.field === field)?.message).toBe(WORDS)
    expect(validateDraftLines(setLineAmount(emptyItemizedDraft('KWD'), 1, 'lineTotal', '1.23'))).toEqual([])
  })
  it('the printed total', () => {
    expect(adjustmentProblems(setPrintedTotal(emptyItemizedDraft('KWD'), '1.234'))).toEqual([`Printed total on Tax & service: ${WORDS}`])
  })
  it.each(['tip', 'discount', 'service', 'tax', 'rounding'] as const)('the %s box', (field) => {
    const draft = answerAdjustment(emptyItemizedDraft('KWD'), field, '1.234', 'KWD')
    expect(adjustmentProblems(draft).join()).toContain(WORDS)
    expect(adjustmentProblems(answerAdjustment(emptyItemizedDraft('KWD'), field, '1.23', 'KWD'))).toEqual([])
  })
})
