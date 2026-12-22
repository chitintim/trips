import { describe, it, expect } from 'vitest'
import { stepsBackToLeave } from './tripNavigation'

describe('stepsBackToLeave', () => {
  it('is one step when the trip is still on the entry it was reached at', () => {
    expect(stepsBackToLeave(2, 2, 0)).toBe(1)
  })
  it('undoes the tabs visited since arriving', () => {
    expect(stepsBackToLeave(2, 5, 0)).toBe(4)
  })
  it('counts open sheets that own a history entry', () => {
    expect(stepsBackToLeave(2, 3, 2)).toBe(4)
  })
  it('has nothing to go back to when the trip was the first entry', () => {
    expect(stepsBackToLeave(0, 3, 0)).toBeNull()
  })
})
