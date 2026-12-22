import { describe, it, expect } from 'vitest'
import { anyOrganizerLabel, unblocksLabel } from './copy'

// Japan 2026: nine organizers can freeze balances; six people are blocked until it happens.
describe('waiting on: who can act vs who is blocked', () => {
  it('separates the two numbers', () => {
    expect(anyOrganizerLabel(9)).toBe('Any organiser can do this (9)')
    expect(unblocksLabel(6)).toBe("6 people can't settle until then")
    expect(unblocksLabel(1)).toBe("1 person can't settle until then")
  })
})
