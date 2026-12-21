// Fetching a page a person pasted, without letting that person aim our server at anything private.
//
// What is enforced (finding SEC-13):
//  - only http(s), only ports 80 and 443, no user:password in the address;
//  - the host name is resolved here (A and AAAA) and EVERY answer must be a public address: loopback, private (RFC 1918),
//    carrier-grade NAT, link-local (including the cloud metadata address 169.254.169.254), unique-local (fc00::/7), multicast,
//    documentation and reserved ranges are refused, as are IPv6 forms that embed an IPv4 address (::ffff:a.b.c.d, 64:ff9b::/96, 6to4);
//    names ending .internal, .local or .localhost, and the name localhost, are refused before any lookup;
//  - redirects are followed by hand (at most 6, short links often chain 4-5)  and every hop gets the same checks;
//  - one clock covers the whole thing (lookups, redirects and reading the body): 10 seconds;
//  - the body is read as a stream and stops at 1 MB, whatever the server says about its length;
//  - only text-like content types are read.
// Every failure is ONE error with ONE message, so a person cannot use the replies to map what is inside our network.
//
// Known limit, stated plainly: Deno's fetch does its own lookup after ours, so a name that answers with a public address the first
// time and a private one the second (DNS rebinding) is not caught here. The 10-second clock, the text-only and 1 MB limits, and the fact that
// nothing but extracted text ever goes back to the person (never raw bytes or headers) keep that small.

import { AiCallError } from '../_shared/aiError.ts'

export const URL_FETCH_TOTAL_MS = 10_000
export const URL_MAX_BODY_BYTES = 1_000_000
export const URL_MAX_REDIRECTS = 6
export const URL_TEXT_CAP_BYTES = 50_000
export const URL_MAX_LENGTH = 2048
/** The one thing a person is ever told when a page cannot be read, whatever the reason. */
export const UNREADABLE_PAGE_MESSAGE = "Couldn't read that page"

function unreadable(detail: string): AiCallError {
  return new AiCallError('unreadable', detail, UNREADABLE_PAGE_MESSAGE, 422)
}

// ---------------------------------------------------------------------------
// Addresses
// ---------------------------------------------------------------------------

function parseIPv4(s: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s)
  if (!m) return null
  const parts = m.slice(1).map(Number)
  return parts.every((n) => n >= 0 && n <= 255) ? parts : null
}

/** True when an IPv4 address (as 4 numbers) is a public, routable unicast address. */
export function isPublicIPv4(p: number[]): boolean {
  const [a, b, c] = p
  if (a === 0) return false // "this network"
  if (a === 10) return false // private
  if (a === 100 && b >= 64 && b <= 127) return false // carrier-grade NAT
  if (a === 127) return false // loopback
  if (a === 169 && b === 254) return false // link-local, includes the metadata address
  if (a === 172 && b >= 16 && b <= 31) return false // private
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false // protocol assignments, documentation
  if (a === 192 && b === 88 && c === 99) return false // old 6to4 relay
  if (a === 192 && b === 168) return false // private
  if (a === 198 && (b === 18 || b === 19)) return false // benchmarking
  if (a === 198 && b === 51 && c === 100) return false // documentation
  if (a === 203 && b === 0 && c === 113) return false // documentation
  if (a >= 224) return false // multicast, reserved, broadcast
  return true
}

/** Expands an IPv6 text address to 8 16-bit groups, or null if it is not valid. Handles `::` and a trailing dotted IPv4. */
export function parseIPv6(input: string): number[] | null {
  let s = input.toLowerCase()
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1)
  const zone = s.indexOf('%')
  if (zone >= 0) s = s.slice(0, zone)
  if (!s.includes(':')) return null
  let tailV4: number[] | null = null
  const lastColon = s.lastIndexOf(':')
  const tail = s.slice(lastColon + 1)
  if (tail.includes('.')) {
    tailV4 = parseIPv4(tail)
    if (!tailV4) return null
    s = s.slice(0, lastColon + 1) + '0:0'
  }
  const halves = s.split('::')
  if (halves.length > 2) return null
  const toGroups = (h: string): number[] | null => {
    if (h === '') return []
    const out: number[] = []
    for (const g of h.split(':')) {
      if (!/^[0-9a-f]{1,4}$/.test(g)) return null
      out.push(parseInt(g, 16))
    }
    return out
  }
  const head = toGroups(halves[0])
  const rest = halves.length === 2 ? toGroups(halves[1]) : []
  if (!head || !rest) return null
  let groups: number[]
  if (halves.length === 2) {
    const missing = 8 - head.length - rest.length
    if (missing < 1) return null
    groups = [...head, ...Array(missing).fill(0), ...rest]
  } else {
    groups = head
  }
  if (groups.length !== 8) return null
  if (tailV4) {
    groups[6] = (tailV4[0] << 8) | tailV4[1]
    groups[7] = (tailV4[2] << 8) | tailV4[3]
  }
  return groups
}

/** True when an IPv6 address (8 groups) is a public unicast address; embedded IPv4 forms are judged by the IPv4 inside. */
export function isPublicIPv6(g: number[]): boolean {
  const v4 = (hi: number, lo: number) => [hi >> 8, hi & 255, lo >> 8, lo & 255]
  if (g.every((x) => x === 0)) return false // ::
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return false // ::1
  // IPv4-mapped (::ffff:a.b.c.d) and the deprecated IPv4-compatible (::a.b.c.d)
  if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || g[5] === 0)) return isPublicIPv4(v4(g[6], g[7]))
  // NAT64 well-known prefix 64:ff9b::/96
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return isPublicIPv4(v4(g[6], g[7]))
  // 6to4 2002::/16 embeds an IPv4 address in groups 1-2
  if (g[0] === 0x2002) return isPublicIPv4(v4(g[1], g[2]))
  // Teredo 2001::/32 hides an IPv4 address (its server and the client, the latter inverted): refused outright. 64:ff9b:1::/48 is local-use NAT64.
  if (g[0] === 0x2001 && g[1] === 0) return false
  if (g[0] === 0x64 && g[1] === 0xff9b && g[2] === 1) return false
  if ((g[0] & 0xfe00) === 0xfc00) return false // fc00::/7 unique local (includes fd00::/8)
  if ((g[0] & 0xffc0) === 0xfe80) return false // fe80::/10 link-local
  if ((g[0] & 0xffc0) === 0xfec0) return false // fec0::/10 site-local (deprecated)
  if ((g[0] & 0xff00) === 0xff00) return false // multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return false // documentation
  if (g[0] === 0x0100 && g.slice(1, 4).every((x) => x === 0)) return false // 100::/64 discard
  return true
}

/** True when the text is a public IPv4 or IPv6 address; false for anything private, reserved or not an address at all. */
export function isPublicIp(text: string): boolean {
  const v4 = parseIPv4(text)
  if (v4) return isPublicIPv4(v4)
  const v6 = parseIPv6(text)
  return v6 ? isPublicIPv6(v6) : false
}

const BLOCKED_SUFFIXES = ['.internal', '.local', '.localhost', '.localdomain', '.home.arpa']

/** Refuses names that can only mean "inside": localhost, *.internal, *.local and friends. */
export function isBlockedHostName(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '')
  if (h === 'localhost' || h === 'metadata' || h === 'metadata.google.internal') return true
  return BLOCKED_SUFFIXES.some((s) => h.endsWith(s))
}

// ---------------------------------------------------------------------------
// The fetch
// ---------------------------------------------------------------------------

export interface SafeFetchDeps {
  /** A or AAAA records for a host name. May throw (no such record). */
  resolveDns(host: string, type: 'A' | 'AAAA'): Promise<string[]>
  fetch: typeof fetch
  /** Injectable clock for tests. */
  now?: () => number
  /** Where an unexpected lookup failure is reported (error name and message only, never the address). Defaults to console.error. */
  log?: (line: string) => void
}

export const realSafeFetchDeps: SafeFetchDeps = {
  resolveDns: (host, type) => Deno.resolveDns(host, type),
  fetch: (input, init) => fetch(input, init),
}

/** True for "this name has no record of that type" (NXDOMAIN or an empty answer), false for anything else going wrong. */
export function isNoRecordError(e: unknown): boolean {
  const name = (e as { name?: unknown })?.name
  if (name === 'NotFound') return true
  if (typeof Deno !== 'undefined' && Deno.errors && e instanceof Deno.errors.NotFound) return true
  const message = e instanceof Error ? e.message : ''
  return /no records? found|nxdomain|no such host/i.test(message)
}

/** Logs the kind of failure and its message with the host name removed, so no pasted address reaches the logs. */
function reportDnsFault(e: unknown, host: string, deps: SafeFetchDeps): void {
  const name = e instanceof Error ? e.name : typeof e
  const raw = e instanceof Error ? e.message : String(e)
  const message = raw.split(host).join('<host>').slice(0, 200)
  const line = `ingest: DNS lookup failed unexpectedly (${name}): ${message}`
  try { (deps.log ?? ((l: string) => console.error(l)))(line) } catch { /* logging must never change the outcome */ }
}

/**
 * Throws (one generic error) unless the URL is a plain http(s) address on port 80 or 443 whose every resolved address is public.
 */
export async function assertPublicUrl(url: URL, deps: SafeFetchDeps): Promise<void> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw unreadable('scheme')
  if (url.username || url.password) throw unreadable('credentials in address')
  const port = url.port === '' ? (url.protocol === 'https:' ? '443' : '80') : url.port
  if (port !== '80' && port !== '443') throw unreadable('port')
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (!host) throw unreadable('no host')
  // An address typed straight in (the URL parser has already turned 0x7f.1, 2130706433 etc. into dotted form).
  if (parseIPv4(host) || host.includes(':')) {
    if (!isPublicIp(host)) throw unreadable('address not public')
    return
  }
  if (isBlockedHostName(host)) throw unreadable('blocked name')
  const answers: string[] = []
  for (const type of ['A', 'AAAA'] as const) {
    try {
      answers.push(...(await deps.resolveDns(host, type)))
    } catch (e) {
      if (isNoRecordError(e)) continue // no record of this type: fine, unless there is no record at all (checked below)
      // The lookup itself failed (not supported, permission, resolver down). Fail closed, because a private address could hide behind
      // the failed lookup, and say so in the function logs so a production fault is visible.
      reportDnsFault(e, host, deps)
      throw unreadable('lookup failed')
    }
  }
  if (answers.length === 0) throw unreadable('no address')
  if (!answers.every((a) => isPublicIp(a))) throw unreadable('address not public')
}

/** Reads at most `max` bytes of a response body (stops and cancels the stream at the cap), returns them as text. */
async function readCapped(response: Response, max: number, signal: AbortSignal): Promise<string> {
  if (!response.body) return ''
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (total < max) {
      if (signal.aborted) throw unreadable('timeout')
      // The clock also stops a server that sends one byte a minute: the read itself is raced against the abort.
      const { done, value } = await withDeadline(reader.read(), signal)
      if (done) break
      const take = Math.min(value.byteLength, max - total)
      chunks.push(take === value.byteLength ? value : value.subarray(0, take))
      total += take
    }
  } finally {
    try { await reader.cancel() } catch { /* already closed */ }
  }
  const all = new Uint8Array(total)
  let at = 0
  for (const c of chunks) { all.set(c, at); at += c.byteLength }
  return new TextDecoder('utf-8', { fatal: false }).decode(all)
}

const TEXT_TYPES = /^(text\/|application\/(xhtml\+xml|json|xml|ld\+json))/i

/** Strips scripts, styles and tags, decodes a few entities, collapses whitespace, caps at URL_TEXT_CAP_BYTES. */
export function htmlToText(raw: string): string {
  const text = raw
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#\d+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const bytes = new TextEncoder().encode(text)
  if (bytes.length <= URL_TEXT_CAP_BYTES) return text
  return new TextDecoder().decode(bytes.slice(0, URL_TEXT_CAP_BYTES))
}

/**
 * Fetches a pasted address as text. Every refusal and every failure is the same AiCallError('unreadable', ..., "Couldn't read that page").
 * The page is DATA: callers hand it to the model inside an untrusted-content wrapper.
 */
export async function fetchPublicText(rawUrl: string, deps: SafeFetchDeps = realSafeFetchDeps, opts: { totalMs?: number } = {}): Promise<string> {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0 || rawUrl.length > URL_MAX_LENGTH) throw unreadable('url length')
  let current: URL
  try {
    current = new URL(rawUrl.trim())
  } catch {
    throw unreadable('invalid url')
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), opts.totalMs ?? URL_FETCH_TOTAL_MS) // ONE clock: lookups, hops and the body
  try {
    for (let hop = 0; hop <= URL_MAX_REDIRECTS; hop++) {
      await withDeadline(assertPublicUrl(current, deps), controller.signal)
      let response: Response
      try {
        response = await deps.fetch(current.toString(), {
          signal: controller.signal,
          redirect: 'manual',
          headers: {
            // A browser-ish UA improves odds on booking sites; we never execute JS.
            'User-Agent': 'Mozilla/5.0 (compatible; TripsIngest/2.0)',
            'Accept': 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8',
          },
        })
      } catch (e) {
        if (e instanceof AiCallError) throw e
        throw unreadable('fetch failed')
      }
      if (response.status >= 300 && response.status < 400 && [301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location')
        try { await response.body?.cancel() } catch { /* ignore */ }
        if (!location || hop === URL_MAX_REDIRECTS) throw unreadable('redirects')
        try {
          current = new URL(location, current)
        } catch {
          throw unreadable('bad redirect')
        }
        continue
      }
      if (!response.ok) {
        try { await response.body?.cancel() } catch { /* ignore */ }
        throw unreadable(`http ${response.status}`)
      }
      const type = response.headers.get('content-type')
      if (type && !TEXT_TYPES.test(type)) {
        try { await response.body?.cancel() } catch { /* ignore */ }
        throw unreadable('content type')
      }
      let raw: string
      try {
        raw = await readCapped(response, URL_MAX_BODY_BYTES, controller.signal)
      } catch (e) {
        if (e instanceof AiCallError) throw e
        throw unreadable('read failed')
      }
      const text = htmlToText(raw)
      if (!text) throw unreadable('empty page')
      return text
    }
    throw unreadable('redirects')
  } finally {
    clearTimeout(timer)
  }
}

/** Rejects with the generic error when the shared clock runs out before `p` settles. */
function withDeadline<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(unreadable('timeout'))
    if (signal.aborted) return onAbort()
    signal.addEventListener('abort', onAbort, { once: true })
    p.then((v) => { signal.removeEventListener('abort', onAbort); resolve(v) }, (e) => { signal.removeEventListener('abort', onAbort); reject(e) })
  })
}
