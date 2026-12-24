/**
 * A to-do, question or receipt title that no message repeats (review 141 section 5.2): asking "Add your passport number" in a chat gets a passport
 * number back in the chat. Too careful is fine: the sender can type it back in. The organiser's own screens show titles as written. Pure.
 */
import { holdsSecret, looksLikeCode } from './secrets.ts'

/** Documents and personal details, as whole words; a plural counts. */
const DETAIL = new RegExp(
  `\\b(?:${[
    'passport', 'visa', 'id', 'identity', 'licen[cs]e', 'insurance', 'policy', 'policies', 'national insurance', 'date of birth', 'birthday', 'dob',
    'medical', 'medication', 'allergy', 'allergies', 'allergic', 'pregnant', 'disability', 'next of kin', 'emergency contact', 'address(?:es)?', 'postcode',
    'phone', 'mobile', 'email', 'bank', 'sort code', 'account', 'iban', 'card', 'pin', 'password', 'passcode', 'code', 'key ?safe', 'lock ?box', 'wi-?fi',
  ].join('|')})s?\\b`,
  'i',
)

/** Four or more digits in a row that are not a year. */
const longNumber = (title: string) => (title.match(/\d{4,}/g) ?? []).some((n) => !/^(19|20)\d\d$/.test(n))

export function isPrivateTitle(title: string, secrets: ReadonlyArray<string | null | undefined> = []): boolean {
  return (
    DETAIL.test(title) ||
    (/\bnumber\b/i.test(title) && /\b(?:your|my)\b/i.test(title)) ||
    longNumber(title) ||
    holdsSecret(title, secrets) ||
    looksLikeCode(title)
  )
}
