import { describe, expect, it } from 'vitest'
import type { ParsedReceiptData } from '../../../lib/receiptParsing'
import { scanNotes } from './wizardState'

const parsed = (extra: Partial<ParsedReceiptData>) => ({ total_matches: true, line_items: [], ...extra }) as unknown as ParsedReceiptData

describe('scanNotes', () => {
  it('says nothing for a clean scan or no scan', () => {
    expect(scanNotes(null)).toEqual({ reconciliation: null, check: null })
    expect(scanNotes(parsed({ overall_confidence: 0.95, review_lines: [] }))).toEqual({ reconciliation: null, check: null })
  })
  it("shows the server's reconciliation note, or a plain one when it sent none", () => {
    expect(scanNotes(parsed({ total_matches: false, reconciliation_note: 'We could only read the total.' })).reconciliation).toBe('We could only read the total.')
    expect(scanNotes(parsed({ total_matches: false })).reconciliation).toContain('do not add up')
  })
  it('asks for a check when the scan was unsure', () => {
    expect(scanNotes(parsed({ overall_confidence: 0.4, review_lines: [1] })).check).toContain('hard to read')
    expect(scanNotes(parsed({ review_lines: [3] })).check).toBe('Please check item 3 against the photo.')
    expect(scanNotes(parsed({ review_lines: [2, 5, 7] })).check).toBe('Please check items 2, 5 and 7 against the photo.')
    expect(scanNotes(parsed({ review_lines: [1, 2, 3, 4, 5, 6] })).check).toBe('Please check 6 of the items against the photo.')
  })
})
