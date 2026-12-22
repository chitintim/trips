import { describe, expect, it } from 'vitest'
import { kindIcon, kindWord, planRowLines } from './planRow'

const words = (input: Parameters<typeof planRowLines>[0]) => {
  const { warning, facts } = planRowLines(input)
  return [warning?.text ?? null, facts.map((f) => f.text).join(' · ')]
}

describe('the second line of a plan row', () => {
  it.each([
    ['flight', 'Flight'],
    ['dining', 'Dining'],
    ['transfer', 'Transfer'],
    ['accommodation', 'Accommodation'],
    ['activity', null],
    ['free_time', null],
    ['other', null],
    ['nonsense', null],
    [null, null],
  ])('kind %s is said as %s', (category, word) => {
    expect(kindWord(category)).toBe(word)
  })

  it.each([
    ['starts with the kind', { category: 'dining', end: 'Until 21:30', where: 'Kappa-tei izakaya' }, [null, 'Dining · Until 21:30 · Kappa-tei izakaya']],
    ['a clash is a line of its own, the facts stay', { category: 'flight', timeClash: true, clashesWith: ['Lunch'], where: 'NRT' }, ['Clashes with Lunch', 'Flight · NRT']],
    ['a cancelled booking wins over a clash and hides nothing', { cancelled: true, timeClash: true, clashesWith: ['Lunch'], checkDate: true, where: 'Hut' }, ['Booking cancelled, needs rebooking', 'Check the date · Hut']],
    ['a clash by web address is said in words', { timeClash: true, clashesWith: ['https://example.test/night-skiing-goryu', 'B'] }, ['Clashes with Night skiing goryu and 1 more', '']],
    ['nothing to say', { category: 'activity' }, [null, '']],
  ])('%s', (_name, input, expected) => {
    expect(words(input)).toEqual(expected)
  })

  it('gives every row an icon', () => {
    expect(kindIcon('flight')).toBe('plane')
    expect(kindIcon(null, 'accommodation')).toBe('bed')
    expect(kindIcon(null, null)).toBe('ticket')
  })
})
