import { describe, it, expect } from 'vitest'
import { safeExternalUrl, externalHostLabel, organizerLinkLabel, fullCostLink } from './organizerLink'

describe('organizerLink', () => {
  it('accepts http(s) and derives host', () => {
    expect(externalHostLabel('https://www.booking.com/hotel/x?a=1')).toBe('booking.com')
    expect(organizerLinkLabel(' http://example.org/p ')).toBe("Organiser's link: example.org")
  })
  it('rejects non-http schemes and junk', () => {
    expect(safeExternalUrl('javascript:alert(1)')).toBeNull()
    expect(safeExternalUrl('mailto:a@b.c')).toBeNull()
    // A web address without its scheme gets https:// (integrator ruling).
    expect(safeExternalUrl('booking.com')).toBe('https://booking.com/')
    expect(safeExternalUrl('')).toBeNull()
    expect(organizerLinkLabel(null)).toBeNull()
  })
})

describe('the full-cost link', () => {
  const url = 'https://docs.example.com/costs'
  it.each<[string, boolean, string | null, string | null]>([
    ['tracking on', true, url, 'docs.example.com'],
    ['tracking off', false, url, null],
    ['no link', true, null, null],
    ['not a web address', true, 'javascript:alert(1)', null],
  ])('%s', (_name, confirmation_enabled, full_cost_link, host) => {
    expect(fullCostLink({ confirmation_enabled, full_cost_link })?.host ?? null).toBe(host)
  })
})
