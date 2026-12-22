// A strict reader for the subset of iCalendar the feed writes. It throws on anything a calendar app could trip over, and turns times into instants using ONLY the
// VTIMEZONE blocks in the file (no Intl), so a wrong VTIMEZONE shows up as a wrong time.
export interface Prop { name: string; params: Record<string, string>; value: string }
export interface Component { kind: string; props: Prop[]; children: Component[] }

const enc = new TextEncoder()
const TEXT = new Set(['SUMMARY', 'LOCATION', 'DESCRIPTION', 'NAME', 'X-WR-CALNAME'])

export function readIcs(text: string): Component {
  if (!text.endsWith('\r\n')) throw new Error('must end with CRLF')
  if (/[^\r]\n|\r(?!\n)/.test(text)) throw new Error('bare CR or LF')
  const physical = text.slice(0, -2).split('\r\n')
  for (const l of physical) if (enc.encode(l).length > 75) throw new Error(`line over 75 octets: ${l}`)
  const lines: string[] = []
  for (const l of physical) {
    if (l.startsWith(' ')) lines[lines.length - 1] += l.slice(1)
    else lines.push(l)
  }
  const root: Component = { kind: 'ROOT', props: [], children: [] }
  const stack = [root]
  for (const line of lines) {
    const m = /^([A-Z][A-Z0-9-]*)((?:;[A-Z-]+=[^;:]+)*):(.*)$/.exec(line)
    if (!m) throw new Error(`bad content line: ${line}`)
    const [, name, rawParams, value] = m
    if (name === 'BEGIN') {
      const c: Component = { kind: value, props: [], children: [] }
      stack[stack.length - 1].children.push(c)
      stack.push(c)
    } else if (name === 'END') {
      if (stack.pop()!.kind !== value) throw new Error(`END:${value} does not match`)
    } else {
      if (TEXT.has(name) && /(^|[^\\])(\\\\)*([;,]|\\(?![\\;,n]))/.test(value)) throw new Error(`unescaped text in ${name}: ${value}`)
      stack[stack.length - 1].props.push({ name, params: Object.fromEntries(rawParams.split(';').filter(Boolean).map((p) => p.split('='))), value })
    }
  }
  if (stack.length !== 1) throw new Error('unclosed component')
  const cal = root.children[0]
  if (root.children.length !== 1 || cal.kind !== 'VCALENDAR') throw new Error('one VCALENDAR expected')
  for (const req of ['VERSION', 'PRODID']) if (!prop(cal, req)) throw new Error(`no ${req}`)

  const zones = new Set(cal.children.filter((c) => c.kind === 'VTIMEZONE').map((c) => prop(c, 'TZID')!.value))
  const uids = new Set<string>()
  for (const e of events(cal)) {
    for (const req of ['UID', 'DTSTAMP', 'DTSTART', 'SEQUENCE', 'LAST-MODIFIED', 'URL', 'SUMMARY']) {
      if (e.props.filter((p) => p.name === req).length !== 1) throw new Error(`event needs exactly one ${req}`)
    }
    const uid = prop(e, 'UID')!.value
    if (uids.has(uid)) throw new Error(`UID used twice: ${uid}`)
    uids.add(uid)
    if (!/^\d{8}T\d{6}Z$/.test(prop(e, 'DTSTAMP')!.value)) throw new Error('DTSTAMP must be UTC')
    const seq = Number(prop(e, 'SEQUENCE')!.value)
    if (!Number.isInteger(seq) || seq < 0 || seq > 2147483647) throw new Error('SEQUENCE out of range')
    const s = prop(e, 'DTSTART')!
    const end = prop(e, 'DTEND')
    for (const p of [s, end]) {
      if (!p) continue
      if (p.params.VALUE === 'DATE' ? !/^\d{8}$/.test(p.value) : !/^\d{8}T\d{6}$/.test(p.value)) throw new Error(`bad ${p.name} ${p.value}`)
      if (p.params.TZID && !zones.has(p.params.TZID)) throw new Error(`TZID ${p.params.TZID} has no VTIMEZONE`)
    }
    if (end && (end.params.VALUE !== s.params.VALUE || !!end.params.TZID !== !!s.params.TZID)) throw new Error('DTSTART and DTEND must be of the same kind')
    if (end && !(instant(cal, end) > instant(cal, s))) throw new Error(`DTEND is not after DTSTART: ${uid}`)
  }
  return cal
}

export const prop = (c: Component, name: string): Prop | undefined => c.props.find((p) => p.name === name)
export const events = (cal: Component) => cal.children.filter((c) => c.kind === 'VEVENT')
export const byUid = (cal: Component, start: string) => events(cal).find((e) => prop(e, 'UID')!.value.startsWith(start))!

const ms = (v: string) => Date.UTC(+v.slice(0, 4), +v.slice(4, 6) - 1, +v.slice(6, 8), +v.slice(9, 11) || 0, +v.slice(11, 13) || 0)
const offset = (v: string) => (v[0] === '-' ? -1 : 1) * (+v.slice(1, 3) * 60 + +v.slice(3, 5)) * 60_000

/** UTC milliseconds of a DTSTART/DTEND, read with the file's own VTIMEZONE. A date or floating time is read as if UTC. */
export function instant(cal: Component, p: Prop): number {
  const local = ms(p.value)
  if (!p.params.TZID) return local
  const vtz = cal.children.find((c) => c.kind === 'VTIMEZONE' && prop(c, 'TZID')!.value === p.params.TZID)!
  let off = offset(prop(vtz.children[0], 'TZOFFSETTO')!.value)
  for (const o of vtz.children.slice(1)) {
    const from = offset(prop(o, 'TZOFFSETFROM')!.value)
    if (local - from >= ms(prop(o, 'DTSTART')!.value) - from) off = offset(prop(o, 'TZOFFSETTO')!.value)
  }
  return local - off
}
