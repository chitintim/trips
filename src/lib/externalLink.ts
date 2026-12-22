/**
 * Shared external-link helpers. A free-entered link (organizer's "more details", a suggester's link) is an EXTERNAL page
 * (often a booking site), so it is labelled with its destination and never as
 * an in-app breakdown. Only http/https URLs are ever rendered.
 */
/**
 * Is this text a web address at all? "https://example.com/chalet" and "www.villa.com" are; "ask Sam" is not, and nor is any other scheme
 * ("javascript:...", "mailto:...").
 */
export function looksLikeWebAddress(text: string): boolean {
  const t = text.trim()
  if (/\s/.test(t)) return false
  return /^https?:\/\/[^/]/i.test(t) || /^([\p{L}\p{N}-]+\.)+\p{L}{2,}(:\d+)?([/?#].*)?$/u.test(t)
}

/** A web address written without its scheme ("www.villa.com") gets "https://"; anything else is returned as typed (trimmed). */
export function withScheme(raw: string): string {
  const t = raw.trim()
  return !/^https?:\/\//i.test(t) && looksLikeWebAddress(t) ? `https://${t}` : t
}

export function safeExternalUrl(raw: string | null | undefined): string | null {
  const t = withScheme(raw ?? '')
  if (!t) return null
  try {
    const u = new URL(t)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null
  } catch {
    return null
  }
}

export function externalHostLabel(raw: string | null | undefined): string | null {
  const href = safeExternalUrl(raw)
  if (!href) return null
  return new URL(href).hostname.replace(/^www\./i, '') || null
}
