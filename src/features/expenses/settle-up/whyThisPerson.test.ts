import { describe, expect, it } from 'vitest'
import { whyThisPerson } from './whyThisPerson'

const t = (from: string, to: string, amount: number) => ({ from, to, amount, fromName: from, toName: to })
const ask = (suggested: ReturnType<typeof t>[], direct: ReturnType<typeof t>[]) => whyThisPerson({ suggested, direct, viewerId: 'me', currency: 'GBP', firstName: (id) => id })

describe('why this person', () => {
  it('says nothing when nothing differs, to the penny or two of rounding', () => {
    expect(ask([t('me', 'olivia', 20)], [t('me', 'olivia', 20.01)])).toBeNull()
    expect(ask([], [t('me', 'olivia', 20)])).toBeNull()
  })

  it('explains paying one person the lot, with the person-by-person figures', () => {
    // person by person Olivia owes Marcus the £10 herself: the lists must add up to the same balances, so she is the one who passes it on
    expect(ask([t('me', 'olivia', 30)], [t('me', 'olivia', 20), t('me', 'marcus', 10), t('olivia', 'marcus', 10)])).toEqual({
      sentence: 'You pay olivia the lot, and they pass on what the others are due. That way there are fewer payments, and your total is the same.',
      without: [
        { userId: 'olivia', name: 'olivia', amount: 20, theyPayMe: false },
        { userId: 'marcus', name: 'marcus', amount: 10, theyPayMe: false },
      ],
    })
  })

  it('does not say "the lot" when the one payment is smaller, and shows what would come back', () => {
    const why = ask([t('me', 'olivia', 20)], [t('me', 'olivia', 30), t('ben', 'me', 10)])
    expect(why?.sentence).toBe('Payments are combined so there are fewer of them, which is why you may be paying somebody you don\'t owe directly. Your total is the same.')
    expect(why?.without[1]).toEqual({ userId: 'ben', name: 'ben', amount: 10, theyPayMe: true })
  })

  it('gives both totals, and claims no sameness, when person by person comes to something else (triage A1)', () => {
    expect(ask([t('me', 'olivia', 100)], [t('me', 'olivia', 100), t('me', 'marcus', 40)])?.sentence).toBe('Person by person it comes to £140.00, not the £100.00 shown here.')
    expect(ask([t('me', 'olivia', 30)], [t('me', 'olivia', 25), t('me', 'ben', 5), t('cat', 'me', 10)])?.sentence).toBe('Person by person it comes to £20.00, not the £30.00 shown here.')
  })

  it('does not say the totals are the same when they are a penny apart', () => {
    expect(ask([t('me', 'olivia', 30)], [t('me', 'olivia', 20), t('me', 'marcus', 10.01)])?.sentence).toBe('Payments are combined so there are fewer of them, which is why you may be paying somebody you don\'t owe directly.')
  })

  it('does not say they pass anything on when they keep it all, as after a balance has moved to another trip', () => {
    // I owed Cat, Cat now owes Ben (her balance moved), Ben owes Olivia: listed, I pay Olivia, and she owes nobody
    const why = ask([t('me', 'olivia', 50)], [t('me', 'cat', 50), t('cat', 'ben', 50), t('ben', 'olivia', 50)])
    expect(why?.sentence).toBe('Payments are combined so there are fewer of them, which is why you may be paying somebody you don\'t owe directly. Your total is the same.')
  })
})
