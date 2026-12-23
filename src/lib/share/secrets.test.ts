import { describe, expect, it } from 'vitest'
import { holdsSecret, looksLikeCode, withoutSecrets } from './secrets'

describe('withoutSecrets', () => {
  it('takes a reference out with its label, and leaves other words alone', () => {
    expect(withoutSecrets('Hire shop (ref REF-1003) at 09:00', ['REF-1003'])).toBe('Hire shop at 09:00')
    expect(withoutSecrets('Table a1 for 12', ['a1', null, undefined])).toBe('Table a1 for 12')
  })
})

describe('holdsSecret', () => {
  it.each([
    ['The code is 4471#', ['4471#'], true],
    ['Use code 4471 at the gate', ['CODE-4471'], true],
    ['use c o d e - 4 4 7 1', ['CODE-4471'], true],
    ['Dinner at 19:00', ['4471#', null], false],
    ['anything', ['a1'], false],
    ['', ['4471'], false],
  ])('%s', (text, secrets, expected) => expect(holdsSecret(text, secrets)).toBe(expected))
})

describe('looksLikeCode', () => {
  it.each(['The door code is 4471#', 'Door code: 4471', 'code 4471', 'Wi-Fi: sakura2027', 'Wifi password is Snow1234', 'PIN 0420', 'The code for the back gate is 88*21'])('warns: %s', (t) =>
    expect(looksLikeCode(t)).toBe(true)
  )
  it.each(['Dinner is at 19:00 on 24 Jan', 'I put a pin on the map', 'The door code is on Today', 'Wi-Fi works in the lounge', 'Meet at platform 14', 'Dress code: smart', 'Flight BA005 lands 09:30'])('says nothing: %s', (t) =>
    expect(looksLikeCode(t)).toBe(false)
  )
})
