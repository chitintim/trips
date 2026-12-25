/** Every row of review 141, sections 1.3, 1.4, 2.2 and 2.3, word for word, for both people: and the printed sums add up on thousands of made-up trips. */
import { describe, expect, it } from 'vitest'
import { confirmWords, lookAlikeSentence, positionSums, positionWords, shareNoteWords, sumRows, type LookAlike, type PositionWordsInput, type SumRow, type Waiting } from './positionWords'

const O = { personId: 'o', name: 'Olivia' }
const P = { personId: 'p', name: 'Priya' }
const sent = (who: typeof O, minor: number, disputed = false): Waiting => ({ direction: 'sent', ...who, minor, disputed })
const got = (who: typeof O, minor: number, disputed = false): Waiting => ({ direction: 'received', ...who, minor, disputed })
const input = (ledgerMinor: number, waiting: Waiting[] = [], lookAlikes: LookAlike[] = []): PositionWordsInput => ({
  currency: 'GBP',
  ledgerMinor,
  positionMinor: waiting.reduce((s, w) => s + (w.direction === 'sent' ? w.minor : -w.minor), ledgerMinor),
  waiting,
  lookAlikes,
})
const words = (ledger: number, waiting?: Waiting[], lookAlikes?: LookAlike[]) => positionWords(input(ledger, waiting, lookAlikes))
const w = (headline: string, why: string | null, next: string | null) => ({ headline, why, next })

const TWO_TO_OLIVIA: LookAlike = { direction: 'sent', name: 'Olivia', minor: 3000, count: 2 }
const TWO_FROM_PRIYA: LookAlike = { direction: 'received', name: 'Priya', minor: 3000, count: 2 }

describe('the headline, the why line and the what-next line (141 section 1.3)', () => {
  it.each([
    ['M1', words(-10000, [got(O, 4000)]), { ...w('You owe £140.00', "That's the £100.00 you owed, plus £40.00 Olivia says they sent you, which you'd be paying back.", null), check: "Counting the £40.00 Olivia says they sent you. Check that in Money before you pay." }],
    ['M2', words(10000, [sent(P, 4000)]), w("You're owed £140.00", "That's the £100.00 you were owed, plus £40.00 you sent Priya, which they'd be paying back.", "Priya hasn't confirmed the £40.00 yet. If you didn't send it, take it back in Settle up and you're owed £100.00.")],
    ['M3', words(-10000, [sent(O, 4000)]), w('You owe £60.00', "That's the £100.00 you owed, less £40.00 you sent Olivia.", "Olivia hasn't confirmed the £40.00 yet. £60.00 is what's left once they do.")],
    ['M4', words(10000, [got(P, 4000)]), w("You're owed £60.00", "That's the £100.00 you were owed, less £40.00 Priya says they sent you.", null)],
    ['M5', words(-10000, [sent(O, 10000)]), w('£100.00 sent to Olivia, not confirmed yet', "That's everything you owed.", null)],
    ['M6', words(10000, [got(P, 10000)]), w('Priya says they sent you £100.00', "That's everything you were owed.", null)],
    ['M7', words(-10000, [sent(O, 15000)]), w("You've sent £50.00 more than you owe", 'You owed £100.00 and sent Olivia £150.00.', 'The £50.00 is owed back to you once Olivia confirms the payment arrived.')],
    ['M8', words(10000, [got(P, 15000)]), { ...w('You owe £50.00', 'You were owed £100.00 and Priya says they sent you £150.00, so £50.00 would go back.', null), check: "Counting the £150.00 Priya says they sent you. Check that in Money before you pay." }],
    ['M9', words(0, [sent(O, 4000)]), w("You've sent £40.00 more than you owe", "You didn't owe anything and sent Olivia £40.00.", "It's owed back to you once Olivia confirms it arrived.")],
    ['M10', words(0, [got(P, 4000)]), { ...w('You owe £40.00', 'You were all square and Priya says they sent you £40.00, so that would go back.', null), check: "Counting the £40.00 Priya says they sent you. Check that in Money before you pay." }],
    ['M11', words(-10000, [sent(O, 3000)], [TWO_TO_OLIVIA]), w('You owe £70.00', "That's the £100.00 you owed, less £30.00 you sent Olivia. Two payments of £30.00 look the same, so only one is counted until that's sorted out.", 'If you sent both, £40.00 is left once Olivia confirms them. If you sent one, take the other back in Settle up.')],
    ['M12', words(10000, [got(P, 3000)], [TWO_FROM_PRIYA]), w("You're owed £70.00", "That's the £100.00 you were owed, less £30.00 Priya says they sent you. Two payments of £30.00 look the same, so only one is counted until that's sorted out.", null)],
    ['M13', words(-10000, [sent(O, 4000, true)]), w('You owe £60.00', "That's the £100.00 you owed, less £40.00 you sent Olivia. Olivia says it hasn't arrived.", "It still counts for now, so nobody asks you for it twice. If you didn't send it, take it back in Settle up and you owe £100.00.")],
    ['M14', words(10000, [got(P, 4000, true)]), w("You're owed £60.00", "That's the £100.00 you were owed, less £40.00 you said hasn't arrived.", "It still counts until Priya answers. If they take it back, you're owed £100.00.")],
    ['M15', words(-10000, [got(O, 4000, true)]), { ...w('You owe £140.00', "That's the £100.00 you owed, plus £40.00 you said hasn't arrived.", 'Leave the £40.00 until Olivia answers. If they take it back, you owe £100.00.'), check: "Counting the £40.00 Olivia says they sent you. Check that in Money before you pay." }],
    ['M16', words(10000, [sent(P, 4000, true)]), w("You're owed £140.00", "That's the £100.00 you were owed, plus £40.00 you sent Priya. Priya says it hasn't arrived.", "It still counts for now. If you didn't send it, take it back in Settle up and you're owed £100.00.")],
    ['M17', words(-10000, [sent(O, 10000, true)]), w("£100.00 sent, and Olivia says it hasn't arrived", "That's everything you owed.", "It still counts for now. If you didn't send it, take it back in Settle up and you owe £100.00.")],
    ['M18, you owed', words(-10000, [got(O, 4000), sent({ personId: 't', name: 'Tom' }, 2000)]), { ...w('You owe £120.00', 'Before these, you owed £100.00. You sent Tom £20.00, not confirmed yet. Olivia says they sent you £40.00, not confirmed yet.', null), check: "Counting the £40.00 Olivia says they sent you. Check that in Money before you pay." }],
    ['M18, you were owed', words(10000, [got(O, 4000), got(P, 2000)]), w("You're owed £40.00", 'Before these, you were owed £100.00. Olivia says they sent you £40.00, not confirmed yet. Priya says they sent you £20.00, not confirmed yet.', null)],
    ['M18, all square', words(0, [sent(O, 3000), got(P, 3000)]), w('£30.00 sent to Olivia, not confirmed yet', 'Before these, you were all square. You sent Olivia £30.00, not confirmed yet. Priya says they sent you £30.00, not confirmed yet.', null)],
  ])('%s', (_id, actual, expected) => expect(actual).toEqual(expected))

  it('M7 with several people sent to says "they"', () => {
    expect(words(-10000, [sent(O, 8000), sent({ personId: 't', name: 'Tom' }, 7000)])).toEqual(
      w("You've sent £50.00 more than you owe", 'You owed £100.00 and sent Olivia and Tom £150.00.', 'The £50.00 is owed back to you once they confirm the payments arrived.'),
    )
    expect(words(10000, [got(P, 8000), got({ personId: 't', name: 'Tom' }, 7000)])).toEqual(
      { ...w('You owe £50.00', 'You were owed £100.00 and Priya and Tom say they sent you £150.00, so £50.00 would go back.', null), check: 'Counting the £150.00 Priya and Tom say they sent you. Check that in Money before you pay.' },
    )
  })
  it('says nothing under a figure with nothing waiting', () => {
    expect(words(-10000)).toEqual(w('You owe £100.00', null, null))
    expect(words(250)).toEqual(w("You're owed £2.50", null, null))
    expect(words(0)).toEqual(w('All square', null, null))
  })
  it('names a look-alike pair that is no longer in the waiting list', () => {
    expect(words(-4000, [], [TWO_TO_OLIVIA]).why).toBe("Two payments of £30.00 to Olivia look the same, so only one is counted until that's sorted out.")
  })
  it('prints yen with no pennies', () => {
    expect(positionWords({ ...input(-10000, [sent(O, 4000)]), currency: 'JPY' }).headline).toBe('You owe ¥6,000')
  })
})

describe('M42', () => {
  it('both directions, and three or more', () => {
    expect(lookAlikeSentence(TWO_TO_OLIVIA, 'GBP')).toBe("Two payments of £30.00 to Olivia look the same, so only one is counted until that's sorted out.")
    expect(lookAlikeSentence({ ...TWO_FROM_PRIYA, count: 3 }, 'GBP')).toBe("3 payments of £30.00 from Priya look the same, so only one is counted until that's sorted out.")
    // two of them answered: two are counted, and said to be (review 171 M3)
    expect(lookAlikeSentence({ ...TWO_FROM_PRIYA, count: 3, counted: 2 }, 'GBP')).toBe("3 payments of £30.00 from Priya look the same, so only two are counted until that's sorted out.")
  })
})

describe("the receiver's card (141 section 1.4)", () => {
  const card = (before: number, paid: number, extra: { sender?: string; expectedNothing?: boolean; canDispute?: boolean } = {}) =>
    confirmWords({ sender: 'Priya', currency: 'GBP', paymentMinor: paid, beforeMinor: before, nowMinor: before - paid, expectedNothing: false, canDispute: true, ...extra })
  it.each([
    ['M20', card(-10000, 4000, { sender: 'Olivia' }), { first: 'You already owed £100.00, so this would be money to pay back.', outcome: "If it arrived, you owe £140.00. If it didn't, you owe £100.00 once Olivia takes it back.", tone: 'warn' }],
    ['M21', card(10000, 4000), { first: null, outcome: "If it arrived, £60.00 is left to come. If it didn't, you're owed £100.00 again once Priya takes it back.", tone: 'plain' }],
    ['M22', card(10000, 10000), { first: null, outcome: null, tone: 'plain' }],
    ['M23', card(10000, 15000), { first: 'You were owed £100.00, so £50.00 of this is extra.', outcome: "If it arrived, you owe £50.00 back. If it didn't, you're owed £100.00 again once Priya takes it back. Nothing to pay back until you've confirmed it.", tone: 'warn' }],
    ['M24', card(0, 4000), { first: 'You were all square, so this would be money to pay back.', outcome: "If it arrived, you owe £40.00. If it didn't, you're all square again once Priya takes it back. Nothing to pay back until you've confirmed it.", tone: 'warn' }],
    ['M26', card(10000, 4000, { expectedNothing: true }), { first: "Settle up wasn't expecting anything from Priya, so it's worth checking.", outcome: "If it arrived, £60.00 is left to come. If it didn't, you're owed £100.00 again once Priya takes it back.", tone: 'warn' }],
    ['M26 before M23', card(10000, 15000, { expectedNothing: true }), { first: "Settle up wasn't expecting anything from Priya, so it's worth checking. You were owed £100.00, so £50.00 of this is extra.", outcome: "If it arrived, you owe £50.00 back. If it didn't, you're owed £100.00 again once Priya takes it back. Nothing to pay back until you've confirmed it.", tone: 'warn' }],
  ])('%s', (_id, actual, expected) => expect(actual).toEqual(expected))
  it('M26 is only for somebody who is owed money', () => expect(card(-10000, 4000, { expectedNothing: true }).first).toBe('You already owed £100.00, so this would be money to pay back.'))
  it('ends after "If it arrived" where "It hasn\'t arrived" cannot be said', () => {
    expect(card(-10000, 4000, { canDispute: false }).outcome).toBe('If it arrived, you owe £140.00.')
    expect(card(10000, 4000, { canDispute: false }).outcome).toBe('If it arrived, £60.00 is left to come.')
    expect(card(10000, 15000, { canDispute: false }).outcome).toBe('If it arrived, you owe £50.00 back.')
    expect(card(0, 4000, { canDispute: false }).outcome).toBe('If it arrived, you owe £40.00.')
  })
})

const printed = (rows: SumRow[]) => rows.map((r) => `${r.sign ? `${r.sign} ` : ''}${r.label} ${r.amount}`)

type SumsInput = Parameters<typeof positionSums>[0]
const sums = (ledger: number, waiting: Waiting[], extra: Partial<SumsInput> = {}) =>
  positionSums({ ...input(ledger, waiting), paidMinor: 0, shareMinor: 0, paidBackMinor: 0, receivedBackMinor: 0, carried: [], ...extra })
const priya = (waiting: Waiting[]) => sums(-10000, waiting, { shareMinor: 10000 })
const olivia = (waiting: Waiting[]) => sums(10000, waiting, { paidMinor: 20000, shareMinor: 10000 })
const second = (s: ReturnType<typeof positionSums>) => {
  expect(s.map((x) => x.heading)).toEqual([null, "With what's not confirmed yet"])
  return printed(s[1]!.rows)
}

describe('"How this adds up" as printed (141 sections 2.2 and 2.3)', () => {
  it('sum 1, for each of them', () => {
    expect(printed(priya([sent(O, 4000)])[0]!.rows)).toEqual(['Your share of everything £100.00', '= You owed £100.00'])
    expect(printed(olivia([got(P, 4000)])[0]!.rows)).toEqual(['You paid for the group £200.00', '− Your share of everything £100.00', '= You were owed £100.00'])
  })
  it.each([
    ['reverse, Priya', priya([got(O, 4000)]), ['You owed £100.00', '+ Olivia says they sent you £40.00', '= You owe £140.00']],
    ['reverse, Olivia', olivia([sent(P, 4000)]), ['You were owed £100.00', '+ You sent Priya, not confirmed yet £40.00', "= You're owed £140.00"]],
    ['forward, Priya', priya([sent(O, 4000)]), ['You owed £100.00', '− You sent Olivia, not confirmed yet £40.00', '= You owe £60.00']],
    ['forward, Olivia', olivia([got(P, 4000)]), ['You were owed £100.00', '− Priya says they sent you £40.00', "= You're owed £60.00"]],
    ['full, Priya', priya([sent(O, 10000)]), ['You owed £100.00', '− You sent Olivia, not confirmed yet £100.00', '= Nothing left to pay £0.00']],
    ['full, Olivia', olivia([got(P, 10000)]), ['You were owed £100.00', '− Priya says they sent you £100.00', '= Nothing left to come £0.00']],
    ['too much, Priya', priya([sent(O, 15000)]), ['You sent Olivia, not confirmed yet £150.00', '− You owed £100.00', '= More than you owed £50.00']],
    ['too much, Olivia', olivia([got(P, 15000)]), ['Priya says they sent you £150.00', '− You were owed £100.00', '= You owe £50.00']],
    ['look-alikes, Priya', priya([sent(O, 3000)]), ['You owed £100.00', '− You sent Olivia, not confirmed yet £30.00', '= You owe £70.00']],
    ['look-alikes, Olivia', olivia([got(P, 3000)]), ['You were owed £100.00', '− Priya says they sent you £30.00', "= You're owed £70.00"]],
    ['disputed forward, Priya', priya([sent(O, 4000, true)]), ['You owed £100.00', "− You sent Olivia, who says it hasn't arrived £40.00", '= You owe £60.00']],
    ['disputed forward, Olivia', olivia([got(P, 4000, true)]), ['You were owed £100.00', "− Priya says they sent you. You said it hasn't arrived £40.00", "= You're owed £60.00"]],
    ['disputed reverse, Priya', priya([got(O, 4000, true)]), ['You owed £100.00', "+ Olivia says they sent you. You said it hasn't arrived £40.00", '= You owe £140.00']],
    ['no debt, sender', sums(0, [sent(O, 4000)]), ['You sent Olivia, not confirmed yet £40.00', '= More than you owed £40.00']],
    ['no debt, receiver', sums(0, [got(P, 4000)]), ['Priya says they sent you £40.00', '= You owe £40.00']],
  ])('%s', (_id, actual, expected) => expect(second(actual)).toEqual(expected))

  it('one sum with nothing waiting (M53, M54, M58, M59, M62)', () => {
    const s = sums(-1000, [], { paidMinor: 5000, shareMinor: 9000, paidBackMinor: 4000, receivedBackMinor: 1000 })
    expect(s).toHaveLength(1)
    expect(s[0]!.heading).toBeNull()
    expect(printed(s[0]!.rows)).toEqual(['Your share of everything £90.00', '+ Paid back to you £10.00', '− You paid for the group £50.00', "− You've paid back £40.00", '= You owe £10.00'])
    expect(printed(sums(0, [], { paidMinor: 500, shareMinor: 500 })[0]!.rows)).toEqual(['You paid for the group £5.00', '− Your share of everything £5.00', '= All square £0.00'])
    expect(printed(sums(0, [])[0]!.rows)).toEqual(['= All square £0.00'])
    expect(printed(sums(300, [], { paidMinor: 300 })[0]!.rows)).toEqual(['You paid for the group £3.00', "= You're owed £3.00"])
  })
  it('a middle row of nothing (M63), and waiting both ways', () => {
    const s = sums(0, [sent(O, 3000), got(P, 3000)], { paidMinor: 500, shareMinor: 500 })
    expect(printed(s[0]!.rows).slice(-1)).toEqual(['= You were all square £0.00'])
    expect(printed(s[1]!.rows)).toEqual(['You sent Olivia, not confirmed yet £30.00', '− Priya says they sent you £30.00', '= All square £0.00'])
  })
  it('money from and to other trips (M60, M61), and the note under the share (M55)', () => {
    const carried = [
      { id: '1', trip: 'Sicily', person: 'Marcus', minor: -100, moved: false },
      { id: '2', trip: 'Sicily', person: 'Marcus', minor: 200, moved: false },
      { id: '3', trip: 'Japow', person: 'Marcus', minor: 300, moved: true },
      { id: '4', trip: 'Japow', person: 'Marcus', minor: -400, moved: true },
    ]
    const rows = sums(-1000, [], { shareMinor: 1000, carried, shareNote: '£1.00 of that is items nobody has picked yet. They count as yours for now.' })[0]!.rows
    expect(rows.map((r) => r.label)).toEqual(['Your share of everything', 'From Sicily: you owed Marcus', 'Now on Japow: Marcus owed you', 'From Sicily: Marcus owed you', 'Now on Japow: you owed Marcus', 'You owe'])
    expect(rows[0]!.note).toBe('£1.00 of that is items nobody has picked yet. They count as yours for now.')
  })
  it('prints old pennies as Rounding, the right way round (M74)', () => {
    expect(printed(sums(-1000, [], { shareMinor: 1001 })[0]!.rows)).toEqual(['Your share of everything £10.01', '− Rounding £0.01', '= You owe £10.00'])
    expect(printed(sums(-1000, [], { shareMinor: 999 })[0]!.rows)).toEqual(['Your share of everything £9.99', '+ Rounding £0.01', '= You owe £10.00'])
  })
  it('reads the signs out, and only the result is strong', () => {
    const rows = sumRows([{ key: 'a', label: 'A', minor: -500 }, { key: 'b', label: 'B', minor: -100 }, { key: 'c', label: 'C', minor: 200 }, { key: 'z', label: 'Z', minor: 0 }], { label: 'You owe', minor: -400 }, 'GBP')
    expect(rows.map((r) => [r.key, r.sign, r.spoken, r.minor, r.strong])).toEqual([['a', '', '', 500, false], ['b', '+', 'plus', 100, false], ['c', '−', 'less', 200, false], ['result', '=', 'comes to', 400, true]])
  })
})

describe('the note under "Your share" (M55 to M57)', () => {
  it('items, with what is on no item on the same line', () => {
    expect(shareNoteWords('JPY', 4200, 4300)).toBe("¥4,200 of that is items nobody has picked yet. They count as yours for now. ¥100 more is service or rounding that isn't on any item.")
  })
  it('receipts nobody has picked from', () => {
    expect(shareNoteWords('JPY', 4300, 4300)).toBe('¥4,300 of that is receipts nobody has picked from yet. They count as yours for now.')
  })
  it('nothing pending, no note', () => expect(shareNoteWords('GBP', 0, 0)).toBeUndefined())
})
