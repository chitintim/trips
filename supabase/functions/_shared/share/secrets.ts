/**
 * Booking references and door codes in text that is about to leave the app, or to be read by people who may not see them. Pure.
 * `secrets` is what is saved on the trip (the app's lib/queries/useTripSecrets); `looksLikeCode` is a guess about text nobody saved as a code.
 */
type Secrets = ReadonlyArray<string | null | undefined>

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const usable = (secrets: Secrets) => secrets.flatMap((s) => (s && s.trim().length >= 3 ? [s.trim()] : []))

/** Takes every reference and code out of a text. */
export function withoutSecrets(text: string, secrets: Secrets): string {
  let out = text
  for (const s of usable(secrets)) out = out.replace(new RegExp(`(?<![A-Za-z0-9])(?:ref(?:erence)?[ :]+)?${escape(s)}(?![A-Za-z0-9])`, 'gi'), '')
  return out === text ? text : out.replace(/\(\s*\)/g, '').replace(/[ \t]{2,}/g, ' ').replace(/ +([,.])/g, '$1').replace(/[ ,·:-]+$/gm, '')
}

const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

/** True when a saved reference or code is in the text. Spaces, case and punctuation do not hide it, as in the database's own check. */
export function holdsSecret(text: string, secrets: Secrets): boolean {
  const found = plain(text)
  return usable(secrets).some((s) => plain(s).length >= 3 && found.includes(plain(s)))
}

const SAID = /\b(?:code|password|passcode|pass|pin|combination|wi-?fi|key ?safe|lock ?box)\b(?:\s+(?:is|for\b[^.\n:]{1,30}?\bis)\b|\s*[:=#])\s*["'“‘]?(?=[^\s"'”’]*\d)[^\s"'”’]{3,}/i
const BARE = /\b(?:code|passcode|pin|password)\s+#?\d[\d#*-]{2,}/i

/** "The door code is 4471#", "Wi-Fi: sakura2027". A guess: it may only ever warn, never stop anybody. */
export function looksLikeCode(text: string): boolean {
  return SAID.test(text) || BARE.test(text)
}
