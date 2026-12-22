import { describe, expect, it } from 'vitest'
import { countOf } from './plural'
import { invitedLine, placesCell } from '../features/people/lib/peopleWords'

describe('counts agree with their noun', () => {
  it('countOf', () => {
    expect(countOf(1, 'day')).toBe('1 day')
    expect(countOf(0, 'day')).toBe('0 days')
    expect(countOf(1, 'person', 'people')).toBe('1 person')
    expect(countOf(2, 'person', 'people')).toBe('2 people')
  })
  it('a trip with one place', () => {
    expect(placesCell(1, 1)).toBe('Full · 1 of 1 place taken')
    expect(invitedLine(3, 1)).toBe('3 invited for 1 place')
    expect(placesCell(9, 8)).toBe('Full · 8 places for 9 going')
  })
})
