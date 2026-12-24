import { describe, expect, it } from 'vitest'
import { isPrivateTitle } from './privateTitle'

const PRIVATE = [
  'Send me your passport number', 'Upload passports', 'Sort your visa', 'Bring photo ID', 'Check your identity papers',
  'Driving licence', 'Scan your license', 'Buy travel insurance', 'Policy details', 'National Insurance number', 'Add your date of birth',
  'When is your birthday?', 'Buy a birthday card', 'DOB for the booking', 'Medical form', 'List your medication', 'Any allergy?', 'Allergies and diet',
  'Tell us if you are allergic to nuts', 'Say if you are pregnant', 'Disability access needs', 'Next of kin', 'Emergency contact', 'Home address',
  'Addresses for the postcards', 'Your postcode', 'Phone the villa', 'Mobile numbers', 'Email me the ticket', 'Bank details', 'Sort code please',
  'Account for the deposit', 'Your IBAN', 'Bring a card', 'Set a PIN', 'Change the password', 'Passcode for the gate', 'Door code', 'Find the key safe',
  'Lockbox at the back', 'Wi-Fi at the chalet', 'Add your frequent flyer number', 'What is my seat number', 'Quote 847261 at the desk', 'Ref 2207 1188', 'Flight BA2301',
]
const PUBLIC = [
  'Book your ski hire', 'Bring 4 plates', 'Trip photos 2027', 'Where shall we stay?', 'Pick a number of nights', 'Pay the villa deposit', 'Pack for 2026 weather',
  'Say if you are coming', 'Idea for dinner', 'Choose your room', 'Decide on the boat', 'Accommodation: vote', 'Cardboard boxes', 'Bring your swimming things', 'Book 120 minutes of court time', 'Compile the playlist',
]

describe('isPrivateTitle: a title a message must not repeat (141 section 5.2)', () => {
  it('tests at least forty titles', () => expect(PRIVATE.length + PUBLIC.length).toBeGreaterThanOrEqual(40))
  it.each(PRIVATE)('private: %s', (t) => expect(isPrivateTitle(t)).toBe(true))
  it.each(PUBLIC)('not private: %s', (t) => expect(isPrivateTitle(t)).toBe(false))
  it('knows a saved reference or code however it is spaced', () => {
    expect(isPrivateTitle('Show XQ7 RT at the gate', ['xq7rt'])).toBe(true)
    expect(isPrivateTitle('Show XQ7 RT at the gate', [null, undefined, 'ZZZ'])).toBe(false)
  })
  it('knows text that reads like a code', () => expect(isPrivateTitle('Gate is 12#, wifi: sun99')).toBe(true))
  it('any case', () => expect(isPrivateTitle('PASSPORT')).toBe(true))
})
