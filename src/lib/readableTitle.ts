/**
 * What to show when somebody pasted a web address where a title goes ("https://example.test/night-skiing-goryu"): words, with the link kept apart. The
 * stored title is never changed.
 */
import { externalHostLabel, safeExternalUrl } from './externalLink'

export interface ReadableTitle {
  text: string
  /** The address, when the title was one: draw it as a link of its own, named `host`. */
  href: string | null
  host: string | null
}

/** The last part of the address when it is words: "night-skiing-goryu" -> "Night skiing goryu". Ids and numbers are not. */
function slugWords(href: string): string | null {
  let last: string | undefined
  try {
    last = decodeURIComponent(new URL(href).pathname.split('/').filter(Boolean).pop() ?? '')
  } catch {
    return null
  }
  const words = last.replace(/\.html?$/i, '').split(/[-_+\s]+/).filter(Boolean)
  if (words.length < 2 || words.length > 10 || !words.every((w) => /^[\p{L}']{1,20}$|^\d{1,4}$/u.test(w)) || words.every((w) => /^\d+$/.test(w))) return null
  const text = words.join(' ')
  return text[0].toUpperCase() + text.slice(1)
}

export function readableTitle(title: string): ReadableTitle {
  const raw = title.trim()
  const href = /^(https?:\/\/|www\.)\S+$/i.test(raw) ? safeExternalUrl(/^www\./i.test(raw) ? `https://${raw}` : raw) : null
  const host = href ? externalHostLabel(href) : null
  if (!href || !host) return { text: title, href: null, host: null }
  return { text: slugWords(href) ?? `Link to ${host}`, href, host }
}

/** What a link is called in running text: the page's title when we have it, else the site ("example.test"). Never the whole address. */
export function linkName(href: string, title?: string | null): string {
  const known = title?.trim()
  if (known && !readableTitle(known).href) return known
  return externalHostLabel(href) ?? known ?? href
}

/** Is a link's text just the address it opens? ("www.example.test/a" for "https://www.example.test/a"). Web addresses only. */
export function isOwnAddress(text: string, href: string): boolean {
  if (!/^https?:\/\//i.test(href)) return false
  const bare = (value: string) => {
    let out = value.trim()
    try {
      out = decodeURI(out)
    } catch {
      // a stray % stays as written
    }
    return out.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '').toLowerCase()
  }
  return bare(text) === bare(href)
}
