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
    expect(ask([t('me', 'olivia', 30)], [t('me', 'olivia', 20), t('me', 'marcus', 10)])).toEqual({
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
})
