import { describe, expect, it } from 'vitest'
import { DEFAULT_MAX_LENGTH, defaultInputMode, defaultMaxLength, inputHints } from './inputHints'

describe('inputHints', () => {
  it('caps plain text at 200 and lets the caller override', () => {
    expect(inputHints({}).maxLength).toBe(DEFAULT_MAX_LENGTH)
    expect(inputHints({ type: 'text' }).maxLength).toBe(200)
    expect(inputHints({ type: 'text', maxLength: 40 }).maxLength).toBe(40)
  })

  it('does not cut long links or email addresses at 200', () => {
    expect(defaultMaxLength('url')).toBe(2048)
    expect(defaultMaxLength('email')).toBe(254)
  })

  it('sets no length on types where it does nothing', () => {
    for (const t of ['number', 'date', 'time', 'datetime-local', 'checkbox', 'file']) {
      expect(defaultMaxLength(t)).toBeUndefined()
    }
  })

  it('picks the keyboard that fits the type', () => {
    expect(defaultInputMode('tel')).toBe('tel')
    expect(defaultInputMode('email')).toBe('email')
    expect(defaultInputMode('url')).toBe('url')
    expect(defaultInputMode('search')).toBe('search')
    expect(defaultInputMode('number')).toBe('numeric')
    expect(defaultInputMode('number', '0.01')).toBe('decimal')
    expect(defaultInputMode('number', 'any')).toBe('decimal')
    expect(defaultInputMode('text')).toBeUndefined()
  })

  it('an explicit inputMode wins', () => {
    expect(inputHints({ type: 'number', inputMode: 'text' }).inputMode).toBe('text')
  })

  it('search fields show a Search key', () => {
    expect(inputHints({ type: 'search' }).enterKeyHint).toBe('search')
  })
})
