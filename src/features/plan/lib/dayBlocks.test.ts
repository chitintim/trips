import { describe, expect, it } from 'vitest'
import { dayBlocks, dayRangeLabel } from './dayBlocks'

const dates = ['2027-01-30', '2027-01-31', '2027-02-01', '2027-02-02']

describe('dayBlocks', () => {
  it('folds runs of empty days into one block', () => {
    expect(dayBlocks(dates, (d) => d === '2027-02-01')).toEqual([
      { kind: 'gap', from: '2027-01-30', to: '2027-01-31' },
      { kind: 'day', date: '2027-02-01' },
      { kind: 'gap', from: '2027-02-02', to: '2027-02-02' },
    ])
  })

  it('always gives today its own section, even with nothing on it', () => {
    expect(dayBlocks(dates, () => false, '2027-01-31').map((b) => b.kind)).toEqual(['gap', 'day', 'gap'])
  })

  it('handles a 21-day trip with nothing on it as one block', () => {
    const long = Array.from({ length: 21 }, (_, i) => `2027-03-${String(i + 1).padStart(2, '0')}`)
    expect(dayBlocks(long, () => false)).toEqual([{ kind: 'gap', from: '2027-03-01', to: '2027-03-21' }])
  })
})

describe('dayRangeLabel', () => {
  it('names one day, a run within a month and a run across months', () => {
    expect(dayRangeLabel('2027-01-26', '2027-01-26')).toBe('Tue 26 Jan')
    expect(dayRangeLabel('2027-01-26', '2027-01-28')).toBe('Tue 26 to Thu 28 Jan')
    expect(dayRangeLabel('2027-01-30', '2027-02-01')).toBe('Sat 30 Jan to Mon 1 Feb')
  })
})
