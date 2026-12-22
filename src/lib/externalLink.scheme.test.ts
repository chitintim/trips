import { describe, expect, it } from 'vitest'
import { safeExternalUrl, withScheme } from './externalLink'
import { normalizeSuggestionLink } from '../features/decisions/lib/suggestOption'
import { confirmationSettingsPatch } from '../features/people/lib/settingsPatch'
import { googleMapsPlaceUrl } from '../features/places/components/PlaceChip'

describe('a link without its scheme', () => {
  it.each(['www.villa.com', 'villa.com/chalet?x=1'])('%s gets https://', (raw) => {
    expect(withScheme(` ${raw} `)).toBe(`https://${raw}`)
    expect(safeExternalUrl(raw)).toBe(new URL(`https://${raw}`).href)
    expect(normalizeSuggestionLink(raw)).toBe(`https://${raw}`)
  })

  it.each(['javascript:alert(1)', 'data:text/html,x', 'mailto:sam@example.com', 'file:///etc/passwd', 'ask Sam'])('%s is never a link', (raw) => {
    expect(safeExternalUrl(raw)).toBeNull()
    expect(normalizeSuggestionLink(raw)).toBeNull()
    expect(googleMapsPlaceUrl({ name: 'Hut', lat: null, lng: null, google_place_url: raw, google_maps_link: raw })).toMatch(/^https:\/\/www\.google\.com\/maps\//)
  })

  it('reply tracking saves the address with its scheme', () => {
    const patch = confirmationSettingsPatch({ confirmationEnabled: true, confirmationMessage: '', fullCostLink: 'www.villa.com', capacityLimit: '', confirmationDeadlineIso: null, roughCost: 0, currency: 'GBP' })
    expect(patch.full_cost_link).toBe('https://www.villa.com')
  })
})
