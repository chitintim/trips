import { describe, expect, it } from 'vitest'
import { looksLikeWebAddress } from './linkField'

describe('the link to more details', () => {
  it('takes an address with or without https://', () => {
    for (const t of ['https://example.com/chalet', 'http://localhost:3000', 'www.villa.com', 'villa.co.uk/rooms?id=2', ' www.villa.com ']) expect(looksLikeWebAddress(t), t).toBe(true)
  })
  it('refuses text that is no address', () => {
    for (const t of ['ask Sam', 'villa', 'https://', 'see www.villa.com', 'me@villa.com']) expect(looksLikeWebAddress(t), t).toBe(false)
  })
})
