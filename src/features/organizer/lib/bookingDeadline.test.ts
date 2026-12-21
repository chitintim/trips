import { describe, it, expect } from 'vitest'
import { deadlineFieldValue, deadlineToSave } from './bookingDeadline'

describe('booking cancellation deadline round trip', () => {
  it('shows the stored instant on the clock of the zone, not as UTC text', () => {
    expect(deadlineFieldValue('2026-12-12T09:00:00+00:00', 'Asia/Hong_Kong')).toBe('2026-12-12T17:00')
    expect(deadlineFieldValue(null, 'Asia/Hong_Kong')).toBe('')
  })
  it('an untouched field is saved as the stored instant, byte for byte, in every zone', () => {
    for (const tz of ['UTC', 'Asia/Hong_Kong', 'Europe/London', 'America/New_York']) {
      const stored = '2026-12-12T09:00:00+00:00'
      expect(deadlineToSave(deadlineFieldValue(stored, tz), stored, tz)).toBe(stored)
    }
  })
  it('the repeated autumn hour (London, 2026-10-25 01:30 BST and GMT) does not move by an hour on re-save', () => {
    for (const stored of ['2026-10-25T00:30:00Z', '2026-10-25T01:30:00Z']) {
      const field = deadlineFieldValue(stored, 'Europe/London')
      expect(field).toBe('2026-10-25T01:30')
      expect(deadlineToSave(field, stored, 'Europe/London')).toBe(stored)
    }
  })
  it('a changed field is read on the zone clock; blank clears', () => {
    expect(deadlineToSave('2026-12-13T17:00', '2026-12-12T09:00:00Z', 'Asia/Hong_Kong')).toBe('2026-12-13T09:00:00.000Z')
    expect(deadlineToSave('', '2026-12-12T09:00:00Z', 'Asia/Hong_Kong')).toBeNull()
    expect(deadlineToSave('2026-12-13T17:00', null, 'Asia/Hong_Kong')).toBe('2026-12-13T09:00:00.000Z')
  })
})
