#!/usr/bin/env node
// Applies the redesign's targets (build brief, section 5.1) to a folder of measurements. Prints one line per failed target and exits 1.
//
//   node e2e/design/check.mjs <folder>/measurements [--all]        (--all: also one line per screen under each failure)
//
// Screens 320px wide are read from <folder>/320 when it is there. Contrast and `check-design --strict` are not in the measurements and are not checked here.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

export const TRIP_NAMES = ['Japow 2027', 'Croatia Sailing 2027', 'Dolomites 2026', 'Lisbon Long Weekend (the one with all the custard tarts)']

export function load(dir) {
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => ({ name: f.slice(0, -5), ...JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) }))
}

const small = (s) => s.interactive.filter((t) => !t.inSentence && (t.w < 43.5 || t.h < 43.5))
const cut = (s) => s.truncated.filter((t) => !/Leaflet|OpenStreetMap/.test(t.text))
const cutNames = (s) => cut(s).filter((t) => TRIP_NAMES.includes(t.text))
const radius = (r) => (r === '50%' || parseFloat(r) >= 100 ? 'full' : r)
const short = (v) => String(v).replace(/\s+/g, ' ').slice(0, 60)

/**
 * The targets over the screens. `failures` have failed; `skipped` could not be judged because the measurements are older than the measure.
 * A failure is { id, line, screens: [[name, what]] }.
 */
export function check(screens, narrow = []) {
  const failures = []
  const skipped = []
  const fail = (id, line, rows = []) => failures.push({ id, line, screens: rows })
  const union = (get) => [...new Set(screens.flatMap(get))]
  const per = (list, get, show) => list.map((s) => [s.name, get(s)]).filter(([, v]) => v.length).map(([n, v]) => [n, `${v.length}: ${short(show(v[0]))}`])
  const total = (list, get) => list.reduce((n, s) => n + get(s).length, 0)
  const has = (field) => screens.every((s) => s[field] !== undefined)

  const none = (id, what, list, get, show, extra = '') => {
    const rows = per(list, get, show)
    if (rows.length) fail(id, `${what}: ${total(list, get)}${extra} on ${rows.length} screens (target 0), first ${rows[0][0]} (${rows[0][1]})`, rows)
  }
  const atMost = (id, what, values, limit, target = limit) => {
    if (values.length > limit) fail(id, `${what}: ${values.length} (target ${target}): ${short(values.join(', '))}`)
  }

  const sizes = union((s) => Object.keys(s.sizeWeight).map((k) => k.split(' / ')[0])).sort((a, b) => parseFloat(a) - parseFloat(b))
  atMost('font-sizes', 'font sizes', sizes, 6, '5, fails above 6')
  atMost('size-weight', 'size and weight pairs', union((s) => Object.keys(s.sizeWeight)), 12)
  if (has('smallText')) none('small-text', '12px text outside tab names, badges, counts and the tile month', screens, (s) => s.smallText, (t) => t.text)
  else skipped.push('12px text outside its places')
  if (has('longSmallText')) none('long-text', 'sentences of 120 characters or more under 16px', screens, (s) => s.longSmallText, (t) => t.text)
  else skipped.push('long text under 16px')
  if (has('filledButtons')) {
    const rows = screens.filter((s) => s.filledButtons.length > 1).map((s) => [s.name, `${s.filledButtons.length}: ${short(s.filledButtons.join(', '))}`])
    if (rows.length) fail('filled-buttons', `filled buttons: more than one on ${rows.length} screens (target 0 or 1), first ${rows[0][0]} (${rows[0][1]})`, rows)
  } else skipped.push('filled buttons per screen')
  atMost('button-looks', 'button looks', union((s) => Object.keys(s.buttonVariants).map((k) => k.split(' | ').slice(0, 4).join(' | '))), 8)
  none('small-targets', 'targets under 44 x 44', screens, small, (t) => `${t.label} ${t.w}x${t.h}`, ` of ${total(screens, (s) => s.interactive)}`)
  none('crowded', 'pairs closer than 8px', screens, (s) => s.crowdedPairs, (p) => `${p.a} / ${p.b} ${p.gapPx}px`)
  none('cut-names', 'trip names cut at 390', screens, cutNames, (t) => t.text)
  none('cut-names-320', 'trip names cut at 320', narrow, cutNames, (t) => t.text)
  none('cut-text', 'text cut at 390', screens, cut, (t) => t.text)
  none('cut-text-320', 'text cut at 320', narrow, cut, (t) => t.text)
  if (has('appColours')) {
    atMost('colours', 'colours (without avatars, map and charts)', union((s) => s.appColours), 30)
    const off = union((s) => s.offTokenColours)
    if (off.length) fail('off-token-colours', `colours that are no token's value: ${off.length}: ${short(off.join(', '))}`, per(screens, (s) => s.offTokenColours, (c) => c))
  } else atMost('colours', 'colours (all of them: these measurements do not set avatars and the map apart)', union((s) => Object.keys(s.colours)), 30)
  atMost('shadows', 'kinds of shadow', union((s) => Object.keys(s.shadows)), 1)
  atMost('radii', 'corner radii', union((s) => Object.keys(s.radii).map(radius)), 5)
  if (has('behindBars')) none('behind-bars', 'things hidden behind the header or bottom bar at the end of a page', screens, (s) => s.behindBars, (b) => `${b.bar}: ${b.text}`)
  else skipped.push('content behind the bars')
  none('sideways', 'sideways overflow at 390', screens, (s) => (s.horizontalPageOverflow ? ['page'] : []), (v) => v)
  none('sideways-320', 'sideways overflow at 320', narrow, (s) => (s.horizontalPageOverflow ? ['page'] : []), (v) => v)
  return { failures, skipped }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2)
  const dir = args.find((a) => !a.startsWith('--'))
  const screens = dir ? load(dir) : []
  if (!screens.length) {
    console.error('Usage: node e2e/design/check.mjs <folder>/measurements [--all]   (no measurements found)')
    process.exit(2)
  }
  const narrow = load(path.join(dir, '320'))
  const { failures, skipped } = check(screens, narrow)
  console.log(`${screens.length} screens at 390, ${narrow.length || 'none'} at 320.`)
  for (const f of failures) {
    console.log(`FAIL ${f.line}`)
    if (args.includes('--all')) for (const [name, what] of f.screens) console.log(`       ${name}  ${what}`)
  }
  for (const s of [...skipped, ...(narrow.length ? [] : ['anything at 320'])]) console.log(`NOT MEASURED ${s}`)
  console.log(failures.length ? `${failures.length} targets missed.` : 'Every measured target met.')
  process.exit(failures.length ? 1 : 0)
}
