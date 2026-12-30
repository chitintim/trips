import { describe, expect, it } from 'vitest'
import { isUuid } from './isUuid'

describe('isUuid', () => {
  it('takes a trip id in either case', () => {
    expect(isUuid('00000000-0000-4000-8000-000000000001')).toBe(true)
    expect(isUuid('ABCDEF00-1234-4ABC-9DEF-ABCDEF012345')).toBe(true)
  })

  it('refuses everything else', () => {
    for (const text of ['', 'abc', 'trips', '00000000-0000-4000-8000-00000000000', '00000000-0000-4000-8000-000000000001x', ' 00000000-0000-4000-8000-000000000001', '00000000000040008000000000000001', 'g0000000-0000-4000-8000-000000000001']) {
      expect(isUuid(text), text).toBe(false)
    }
  })
})
