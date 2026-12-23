#!/usr/bin/env node
// Applies the redesign's targets (build brief, section 5.1) to a folder of measurements. Prints one line per failed target and exits 1.
//
//   node e2e/design/check.mjs <folder>/measurements [--all] [--original]
//
// --all: also one line per screen under each failure. --original: the ruler as it was first written, with none of the exclusions listed in measure.ts.
// Without it, what each exclusion removed is printed.
//
// Screens 320px wide are read from <folder>/320 when it is there. Contrast and `check-design --strict` are not in the measurements and are not checked here.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

export const TRIP_NAMES = ['Japow 2027', 'Croatia Sailing 2027', 'Dolomites 2026', 'Lisbon Long Weekend (the one with all the custard tarts)', 'Cornwall Surf Week 2027', 'Copenhagen Design Weekend 2025', 'Annecy Paddle Weekend 2027']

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

/** The same screens measured with no exclusions (see measure.ts). Older measurements carry no second set and stay as they are. */
export const withoutExclusions = (screens) => screens.map((s) => ({ ...s, ...s.original }))

/** What each exclusion took out, over all the screens given. One line each. */
export function exclusions(screens) {
  const sum = (key) => screens.reduce((n, s) => n + (s.excluded?.[key] ?? 0), 0)
  const distinct = (list, get) => new Set(list.flatMap((s) => get(s) ?? [])).size
  const gone = (get) => distinct(screens, (s) => get(s.original ?? s)) - distinct(screens, get)
  return [
    `avatar discs: ${gone((s) => s.appColours)} colours, ${gone((s) => s.offTokenColours)} of them no token's (${sum('discColourElements')} elements)`,
    `zero-blur rings: ${gone((s) => Object.keys(s.shadows))} kinds of shadow (${sum('rings')} elements)`,
    `map library corners: ${gone((s) => Object.keys(s.radii ?? {}).map(radius))} radii (${sum('mapCorners')} elements)`,
    `map zoom buttons: ${sum('zoomPairs')} crowded pairs`,
    `pairs that cannot both be tapped, or are one compound control: ${sum('hiddenPairs')} crowded pairs`,
  ]
}

/**
 * The buttons of all the screens by what they are (measure.ts, `buttonRoles`): how many roles, and for each role and state how many looks it was drawn
 * in. "filled: tonal" and "chip: on" are states of "filled" and "chip"; the red strengths are states of "red".
 */
export function rolesAndStates(screens) {
  const states = new Map()
  for (const s of screens) for (const [name, looks] of Object.entries(s.buttonRoles ?? {})) states.set(name, new Set([...(states.get(name) ?? []), ...looks]))
  return { roles: new Set([...states.keys()].map((k) => k.split(':')[0])).size, states: [...states].map(([k, v]) => [k, v.size]).sort((a, b) => a[0].localeCompare(b[0])) }
}

/** Today, Plan, Money and People as pages (no sheet over them): their content should start and end at the same place. */
const EDGE_SCREENS = ['today', 'plan', 'money', 'people']
function unevenEdges(screens) {
  const measured = screens.filter((s) => EDGE_SCREENS.includes(s.screen) && s.edges && s.scope === 'page')
  const key = (s) => `${Math.round(s.edges.left)} to ${Math.round(s.edges.right)}`
  const counts = new Map()
  for (const s of measured) counts.set(key(s), (counts.get(key(s)) ?? 0) + 1)
  const usual = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0]
  return { usual, rows: measured.filter((s) => key(s) !== usual).map((s) => [s.name, key(s)]) }
}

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
    if (rows.length) fail('filled-buttons', `filled or tonal buttons in the top layer: more than one on ${rows.length} screens (target 0 or 1), first ${rows[0][0]} (${rows[0][1]})`, rows)
  } else skipped.push('filled buttons per screen')
  atMost('button-looks', 'button looks', union((s) => Object.keys(s.buttonVariants).map((k) => k.split(' | ').slice(0, 4).join(' | '))), 8)
  none('small-targets', 'targets under 44 x 44', screens, small, (t) => `${t.label} ${t.w}x${t.h}`, ` of ${total(screens, (s) => s.interactive)}`)
  none('crowded', 'pairs closer than 8px', screens, (s) => s.crowdedPairs, (p) => `${p.a} / ${p.b} ${p.gapPx}px`)
  if (has('barCrowding')) none('bar-crowding', 'controls in a pinned bar under 8px from the content that scrolls past', screens, (s) => s.barCrowding, (b) => `${b.label} ${b.gapPx}px`)
  else skipped.push('controls close to the edge of a pinned bar')
  for (const [id, what, field] of [
    ['separators', 'separators (" · ") at the start or end of a line', 'strandedSeparators'],
    ['nav-current', 'faults in which section the bottom bar marks', 'navFaults'],
    ['offline-writes', 'controls that save and look usable with no connection', 'offlineFaults'],
  ]) {
    if (!has(field)) skipped.push(what)
    else none(id, what, [...screens, ...narrow.filter((s) => s[field])], (s) => s[field], (t) => t)
  }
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
  if (has('loadingRows')) none('loading', 'loading rows still on the page when it was measured', screens.filter((s) => !s.busy), (s) => (s.loadingRows ? [s.loadingRows] : []), (n) => `${n} loading`)
  else skipped.push('loading rows')
  if (has('brokenWords')) {
    none('broken-words', 'words broken over lines at 390', screens, (s) => s.brokenWords, (w) => `${w.word} in "${w.text}"`)
    none('broken-words-320', 'words broken over lines at 320', narrow.filter((s) => s.brokenWords), (s) => s.brokenWords, (w) => `${w.word} in "${w.text}"`)
  } else skipped.push('words broken over lines')
  for (const [id, list, width] of [['edges', screens, 390], ['edges-320', narrow, 320]]) {
    const { usual, rows } = unevenEdges(list)
    if (rows.length) fail(id, `content edges of Today, Plan, Money and People at ${width}: ${rows.length} screens differ from the usual ${usual} (target 0), first ${rows[0][0]} (${rows[0][1]})`, rows)
  }
  if (!screens.some((s) => s.edges !== undefined)) skipped.push('content edges')
  if (has('behindBars')) none('behind-bars', 'things hidden behind the header or bottom bar at the end of a page', screens, (s) => s.behindBars, (b) => `${b.bar}: ${b.text}`)
  else skipped.push('content behind the bars')
  none('sideways', 'sideways overflow at 390', screens, (s) => (s.horizontalPageOverflow ? ['page'] : []), (v) => v)
  none('sideways-320', 'sideways overflow at 320', narrow, (s) => (s.horizontalPageOverflow ? ['page'] : []), (v) => v)
  return { failures, skipped }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2)
  const dir = args.find((a) => !a.startsWith('--'))
  const original = args.includes('--original')
  const measured = dir ? load(dir) : []
  const screens = original ? withoutExclusions(measured) : measured
  if (!screens.length) {
    console.error('Usage: node e2e/design/check.mjs <folder>/measurements [--all] [--original]   (no measurements found)')
    process.exit(2)
  }
  const narrowMeasured = load(path.join(dir, '320'))
  const narrow = original ? withoutExclusions(narrowMeasured) : narrowMeasured
  const { failures, skipped } = check(screens, narrow)
  console.log(`${screens.length} screens at 390, ${narrow.length || 'none'} at 320.${original ? ' The original ruler: no exclusions.' : ''}`)
  if (!original) for (const line of exclusions(measured)) console.log(`EXCLUDED ${line}`)
  if (original) {
    for (const [width, list] of [[390, measured], [320, narrowMeasured]]) {
      if (!list.every((s) => s.original?.crowdedTappable)) continue
      const sum = (get) => list.reduce((n, s) => n + get(s.original).length, 0)
      console.log(`CROWDED at ${width}: ${sum((o) => o.crowdedPairs)} pairs by rectangles alone; ${sum((o) => o.crowdedTappable)} where both can be tapped (rule 4 in measure.ts)`)
    }
  }
  const { roles, states } = rolesAndStates(screens)
  if (roles) {
    const looks = new Set(screens.flatMap((s) => Object.keys(s.buttonVariants).map((k) => k.split(' | ').slice(0, 4).join(' | '))))
    console.log(`BUTTONS ${looks.size} looks; ${roles} roles, ${states.length} with their states: ${states.map(([name, n]) => `${name} (${n})`).join(', ')}`)
  }
  for (const f of failures) {
    console.log(`FAIL ${f.line}`)
    if (args.includes('--all')) for (const [name, what] of f.screens) console.log(`       ${name}  ${what}`)
  }
  for (const s of [...skipped, ...(narrow.length ? [] : ['anything at 320'])]) console.log(`NOT MEASURED ${s}`)
  console.log(failures.length ? `${failures.length} targets missed.` : 'Every measured target met.')
  process.exit(failures.length ? 1 : 0)
}
