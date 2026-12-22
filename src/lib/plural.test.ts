import { describe, expect, it } from 'vitest'
import { countOf } from './plural'
import { capacityLine, dashboardCapacityLabel, invitedOverCapacityNote } from './capacityText'

describe('counts agree with their noun', () => {
  it('countOf', () => {
    expect(countOf(1, 'day')).toBe('1 day')
    expect(countOf(0, 'day')).toBe('0 days')
    expect(countOf(1, 'person', 'people')).toBe('1 person')
    expect(countOf(2, 'person', 'people')).toBe('2 people')
  })
  it('a trip with one place', () => {
    expect(capacityLine(1, 1)).toBe('1 of 1 place taken · Full')
    expect(invitedOverCapacityNote(3, 1)).toBe('3 invited for 1 place')
    expect(dashboardCapacityLabel(1, 1)).toBe('1 going · 1 place')
  })
})
