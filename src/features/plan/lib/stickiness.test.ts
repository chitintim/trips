import { describe, expect, it } from 'vitest'
import { maySitStuck, stuckHeader } from './stickiness'

describe('what may stay stuck', () => {
  it('a header up to a quarter of the window', () => {
    expect(stuckHeader(56, 568)).toBe(56)
    expect(stuckHeader(200, 568)).toBe(0)
  })
  it('a bar of ordinary size under it', () => expect(maySitStuck(52, 108, 568)).toBe(true))
  it('not a bar taller than a quarter', () => expect(maySitStuck(226, 0, 844)).toBe(false))
  it('not a bar that takes the stack past three tenths', () => expect(maySitStuck(100, 150, 568)).toBe(false))
})
