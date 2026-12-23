/**
 * An amount is read once, under the currency in force when it is typed, and from then on the number is what moves: every ordered pair of the currencies the
 * app offers, with every way of typing an amount. Changing the currency may keep the number or ask; it never turns it into another number.
 */
import { describe, expect, it } from 'vitest'
import { parseMoneyInput } from '../../../lib/money/parseMoneyInput'
import { getCurrencyExponent, fromMinorUnits } from '../../../lib/money'
import { CURRENCY_LIST } from '../lib/currencyList'
import { step, newSession, type EditorState } from './editorState'
import { pendingCurrency, currencyQuestion, agreement } from './readCurrency'
import { draftAmountMajor, validateForm } from './expenseFormLogic'
import { askedOf } from './heldMoney'
import { emptyWizardDraft } from './wizardState'

// The picker's currencies. None has four decimals.
const CODES = CURRENCY_LIST.map((c) => c.code)
const TYPINGS = [
  '1,234', '1.234', '1.234,56', '1,234.56', '1 234', '1\u00a0234', "1'234", '1’234', '1,234,567', '1.234.567', '1234', '1234.5', '12,50', '12.50', '12.505', '12,505',
  '£1,234', '¥2000', '1234€', 'GBP 12', ' 1234 ', '  12.50\t', '0', '0.00', '-5', '−5', '+5', '', ' ', '1,23.4', '12.3456', '999999999999', 'twelve',
]

const start = (currency: string): EditorState => ({
  draft: { ...emptyWizardDraft({ today: '2026-03-01', baseCurrency: currency, currentUserId: 'u1', allParticipantIds: ['u1'] }), description: 'x' },
  session: newSession(false, null),
})
const type = (s: EditorState, amount: string) => step(s, { type: 'edit', patch: { amount } })
const choose = (s: EditorState, currency: string) => step(s, { type: 'edit', patch: { currency } })

describe('an amount is read once', () => {
  it(`every ordered pair of ${CODES.length} currencies with ${TYPINGS.length} typings`, () => {
    let cases = 0
    for (const from of CODES) {
      for (const text of TYPINGS) {
        const typed = type(start(from), text)
        const read = parseMoneyInput(text, from)
        const value = read.ok ? read.value : null
        expect(draftAmountMajor(typed.draft), `${text} in ${from}`).toBe(value ?? 0)
        // Nothing that cannot be read, and no zero, is ever saved.
        if (!value) expect(validateForm(typed.draft, { title: true, amount: true }).canSubmit).toBe(false)
        for (const to of CODES) {
          cases++
          const moved = choose(typed, to).draft
          const context = `${JSON.stringify(text)} typed in ${from}, then ${to}`
          if (!read.ok && read.ambiguous) {
            // Never read by another currency's rules, there or in a third: only the person says which amount it means.
            for (const d of [moved, choose(choose(typed, to), 'KWD').draft]) {
              expect([d.amount, d.money?.minor, draftAmountMajor(d), validateForm(d, { title: true, amount: true }).canSubmit], context).toEqual([text, null, 0, false])
            }
            if (to !== from) {
              expect(askedOf(moved.amount, moved.money, to)?.from, context).toBe(from)
              const answered = step({ draft: moved, session: typed.session }, { type: 'readAs', text: read.choices[0].text }).draft
              expect(askedOf(answered.amount, answered.money, to), context).toBeNull()
              expect(answered.money?.minor, context).not.toBeNull()
            }
            continue
          }
          if (!read.ok) {
            // It had never been read: it is read now, by the same rules, or still not.
            const now = parseMoneyInput(text, to)
            expect(draftAmountMajor(moved), context).toBe(now.ok ? now.value : 0)
            continue
          }
          const fits = Number.isInteger(Math.round(read.value * 10 ** getCurrencyExponent(to) * 1e6) / 1e6)
          if (fits) {
            expect([draftAmountMajor(moved), pendingCurrency(moved)], context).toEqual([read.value, null])
            // What the box shows reads as the same number: the screen and the save agree.
            const shown = parseMoneyInput(moved.amount, to)
            expect(shown.ok && shown.value, context).toBe(read.value)
          } else {
            expect(pendingCurrency(moved), context).toEqual({ kind: 'typed', from })
            expect([moved.amount, moved.money?.currency, moved.money?.minor], context).toEqual([text, from, read.minor])
          }
          // And back again it is the number typed.
          expect(draftAmountMajor(choose({ draft: moved, session: typed.session }, from).draft), context).toBe(read.value)
        }
      }
    }
    expect(cases).toBe(CODES.length * CODES.length * TYPINGS.length)
  }, 120_000)

  it('the ambiguous "12.505" asks, and a comma amount is never read again as a decimal', () => {
    const gbp = type(start('GBP'), '12.505')
    expect(validateForm(gbp.draft, { title: true, amount: true }).errors.amount).toBe('Did you mean £12,505.00 or £12.51?')
    const yen = type(start('JPY'), '1,234')
    expect(draftAmountMajor(choose(yen, 'GBP').draft)).toBe(1234)
  })

  it('rounding is offered with its before and after, and only the agreed list is taken', () => {
    const s = choose(type(start('GBP'), '12.50'), 'JPY')
    const q = currencyQuestion(s.draft)!
    expect(q.answers[0].changes).toEqual([{ label: 'Amount', before: '£12.50', after: '¥13' }])
    expect(step(s, { type: 'answer', id: 'keepNumbers' }).draft).toBe(s.draft)
    expect(step(s, { type: 'answer', id: 'keepNumbers', agreed: agreement([]) }).draft).toBe(s.draft)
    expect(draftAmountMajor(step(s, { type: 'answer', id: 'keepNumbers', agreed: agreement(q.answers[0].changes) }).draft)).toBe(13)
  })

  it('a question about shares alone, with the amount emptied, states what the shares come to', () => {
    let s: EditorState = { ...start('GBP'), draft: { ...start('GBP').draft, participantIds: ['a', 'b'] } }
    s = step(s, { type: 'edit', patch: { splitMode: 'custom', splitEntries: [] } })
    s = step(s, { type: 'edit', patch: { splitEntries: [{ userId: 'a', value: '3.50' }, { userId: 'b', value: '2.50' }] } })
    expect(currencyQuestion(choose(s, 'JPY').draft)?.answers.map((a) => a.label)).toEqual(['The amounts are in yen: keep the numbers — ¥6', 'Keep it in pounds — £6.00'])
  })

  it('custom shares move by the same rule, and round by largest remainder to the rounded total', () => {
    let s: EditorState = { ...start('GBP'), draft: { ...start('GBP').draft, participantIds: ['a', 'b', 'c'] } }
    s = type(s, '10.00')
    s = step(s, { type: 'edit', patch: { splitMode: 'custom', splitEntries: ['a', 'b', 'c'].map((userId) => ({ userId, value: '' })) } })
    s = step(s, { type: 'edit', patch: { splitEntries: [{ userId: 'a', value: '3.34' }, { userId: 'b', value: '3.33' }, { userId: 'c', value: '3.33' }] } })
    const yen = choose(s, 'JPY')
    expect(pendingCurrency(yen.draft)).toEqual({ kind: 'typed', from: 'GBP' })
    const keep = currencyQuestion(yen.draft)!.answers[0]
    const done = step(yen, { type: 'answer', id: 'keepNumbers', agreed: agreement(keep.changes) }).draft
    expect([done.amount, done.splitEntries.map((e) => e.value), pendingCurrency(done)]).toEqual(['10', ['4', '3', '3'], null])
    expect(validateForm(done, { title: true, amount: true }).canSubmit).toBe(true)
    expect(fromMinorUnits(done.money!.minor!, 'JPY')).toBe(10)
  })
})
