/**
 * Is this text a web address at all? "https://example.com/chalet" and "www.villa.com" are; "ask Sam" is not. Reply tracking's link is saved as typed, so an
 * address stored without "https://" still saves (the browser's own url check used to block the whole form).
 */
export function looksLikeWebAddress(text: string): boolean {
  const t = text.trim()
  if (/\s/.test(t)) return false
  return /^https?:\/\/[^/]/i.test(t) || /^([\p{L}\p{N}-]+\.)+\p{L}{2,}(:\d+)?([/?#].*)?$/u.test(t)
}
