/* eslint-disable @typescript-eslint/no-explicit-any -- loosely typed data */
/** After the run: index.json for the shots, and one summary across every screen's measurements. */
import fs from 'node:fs'
import path from 'node:path'
import { folderProblems, listProblems, readIndex, samePictures } from './folder'
import { MEASUREMENTS, OUT, SHOTS, TRIP_SET } from './out'
// @ts-expect-error -- a plain script with no types
import { rolesAndStates } from './check.mjs'

const add = (m: Map<string, { n: number; screens: Set<string> }>, key: string, n: number, screen: string) => {
  const v = m.get(key) ?? { n: 0, screens: new Set<string>() }
  v.n += n
  v.screens.add(screen)
  m.set(key, v)
}
const table = (head: string[], rows: Array<Array<string | number>>) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.map((c) => String(c).replace(/\|/g, '/')).join(' | ')} |`)].join('\n')

/** What somebody looking at the pictures has to know before judging them. */
const notes = (run: string) => `# Before you look

- These pictures were taken on ${run}. Inside the app the date is fixed at 8 January 2027 (25 January on the trip).
- Pictures in a folder called BEFORE-do-not-judge are an earlier run. Do not report anything from them.
- Every picture is at the screen's real size. For a sheet taller than the screen, --end.png is the same sheet scrolled to its end.
- These sheets save each choice as it is tapped, so they have Done and no Save: Ideas, an open question you can answer, the invite sheet, assistant
  settings, and emails and reminders.
- Pictures of people drawn as emoji were chosen by those people. They stay.
- Files ending --cool or --wide show the dashboard and one trip's Today in each set of trip colours.
- Links show the live address. The map pictures and receipts are drawings made for this run.
`

export default async function summarise() {
  if (!fs.existsSync(path.join(SHOTS, '.index'))) return
  const index = readIndex(SHOTS)
  fs.writeFileSync(path.join(SHOTS, TRIP_SET ? `index-${TRIP_SET}.json` : 'index.json'), JSON.stringify(index, null, 2))
  if (TRIP_SET) return
  const problems = folderProblems(SHOTS, index)
  // Only a full run can be asked for every screen. (Imported here: screens.ts brings the whole test harness with it.)
  if (!process.env.DESIGN_PARTIAL) {
    const { SCREENS } = await import('./screens')
    problems.push(...listProblems(SCREENS, index))
    problems.push(...samePictures(SCREENS, index, (file) => fs.readFileSync(path.join(SHOTS, file))))
    // The lists for the people who look, when every profile was run.
    if (index.some((e) => e.profile === 'large')) problems.push(...(await import('./lists')).writeLists(OUT, SCREENS, index, process.env.DESIGN_PREVIOUS))
  }
  fs.writeFileSync(path.join(SHOTS, 'READ-ME-FIRST.md'), notes(new Date().toISOString().slice(0, 10)))

  const files = fs.readdirSync(MEASUREMENTS).filter((f) => f.endsWith('.json')).sort()
  if (files.length === 0) return fail(problems)
  const all = files.map((f) => ({ name: f.replace('.json', ''), ...JSON.parse(fs.readFileSync(path.join(MEASUREMENTS, f), 'utf8')) }))
  const maps = () => new Map<string, { n: number; screens: Set<string> }>()
  const type = maps()
  const spacing = maps()
  const radii = maps()
  const shadows = maps()
  const borders = maps()
  const variants = maps()
  const colours = new Map<string, { text: number; background: number; border: number; screens: Set<string> }>()
  const truncated = maps()
  const families = new Set<string>()
  const examples = new Map<string, string>()
  for (const s of all) {
    s.fontFamilies.forEach((f: string) => families.add(f))
    for (const [k, n] of Object.entries<number>(s.sizeWeight)) add(type, k, n, s.name)
    for (const [kind, values] of Object.entries<Record<string, number>>(s.spacing)) for (const [v, n] of Object.entries(values)) add(spacing, `${v} ${kind}`, n, s.name)
    for (const [k, n] of Object.entries<number>(s.radii)) add(radii, k, n, s.name)
    for (const [k, n] of Object.entries<number>(s.shadows)) add(shadows, k, n, s.name)
    for (const [k, n] of Object.entries<number>(s.borders)) add(borders, k, n, s.name)
    for (const [k, v] of Object.entries<any>(s.buttonVariants)) {
      add(variants, k, v.count, s.name)
      if (!examples.has(k)) examples.set(k, v.examples.join('; '))
    }
    for (const [k, v] of Object.entries<any>(s.colours)) {
      const c = colours.get(k) ?? { text: 0, background: 0, border: 0, screens: new Set<string>() }
      c.text += v.text
      c.background += v.background
      c.border += v.border
      c.screens.add(s.name)
      colours.set(k, c)
    }
    for (const t of s.truncated) add(truncated, t.text, 1, s.name)
  }
  const looks = new Set([...variants.keys()].map((k) => k.split(' | ').slice(0, 4).join(' | ')))
  const roles = rolesAndStates(all)
  const sorted = (m: Map<string, { n: number; screens: Set<string> }>) => [...m].sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0]))
  const rows = (m: Map<string, { n: number; screens: Set<string> }>) => sorted(m).map(([k, v]) => [k, v.n, v.screens.size])
  const top = (title: string, value: (s: any) => number, show: (s: any) => string) => `### ${title}\n${[...all].sort((a, b) => value(b) - value(a) || a.name.localeCompare(b.name)).slice(0, 12).map((s) => `- ${s.name}: ${show(s)}`).join('\n')}`

  const sizes = new Set([...type.keys()].map((k) => k.split(' / ')[0]))
  const out = [
    '# Measurements summary (iPhone 390x844, light)',
    `${all.length} screens measured. When a sheet is open, only the sheet is measured. "Nodes" counts elements; "screens" counts screens the value appears on.`,
    '## Headline numbers',
    `- Font families rendered: ${[...families].join(', ')}\n- Distinct font sizes: ${sizes.size} (${[...sizes].sort((a, b) => parseFloat(a) - parseFloat(b)).join(', ')})\n- Distinct size/weight pairs: ${type.size}\n- Distinct colours: ${colours.size}\n- Distinct radii: ${radii.size}\n- Distinct shadows: ${shadows.size}\n- Distinct button styles (colours, border, radius, font, height, padding): ${variants.size}\n- Distinct button looks (background, text colour, border, radius only): ${looks.size}\n- Button roles: ${roles.roles}; roles with their states: ${roles.states.map(([name, n]: [string, number]) => `${name} (${n} looks)`).join(', ')}\n- Screens with crowded targets (<8px apart): ${all.filter((s) => s.crowdedPairs.length).length}\n- Targets under 44px, summed over screens: ${all.reduce((n, s) => n + s.under44px, 0)} of ${all.reduce((n, s) => n + s.interactive.length, 0)}\n- Screens with truncated text: ${all.filter((s) => s.truncated.length).length}\n- Screens with sideways page overflow: ${all.filter((s) => s.horizontalPageOverflow).map((s) => s.name).join(', ') || 'none'}`,
    '## Type scale in use (size / weight)',
    table(['size / weight', 'nodes', 'screens'], rows(type).sort((a, b) => parseFloat(String(a[0])) - parseFloat(String(b[0])) || String(a[0]).localeCompare(String(b[0])))),
    '## Spacing on the top three layout levels',
    table(['value and property', 'uses', 'screens'], rows(spacing).sort((a, b) => parseFloat(String(a[0])) - parseFloat(String(b[0])) || String(a[0]).localeCompare(String(b[0])))),
    '## Corner radii',
    table(['radius', 'nodes', 'screens'], rows(radii)),
    '## Shadows',
    table(['box-shadow', 'nodes', 'screens'], rows(shadows)),
    '## Borders',
    table(['border', 'nodes', 'screens'], rows(borders)),
    '## Colours rendered',
    table(['colour', 'text nodes', 'backgrounds', 'borders', 'screens'], [...colours].sort((a, b) => b[1].text + b[1].background + b[1].border - (a[1].text + a[1].background + a[1].border) || a[0].localeCompare(b[0])).map(([k, v]) => [k, v.text, v.background, v.border, v.screens.size])),
    '## Button styles by computed style',
    table(['style', 'instances', 'screens', 'examples'], sorted(variants).map(([k, v]) => [k, v.n, v.screens.size, examples.get(k)!.replace(/\n/g, ' ')])),
    '## Screens',
    top('Most chrome in the first viewport', (s) => s.chrome.percent, (s) => `${s.chrome.px}px (${s.chrome.percent}%), ${s.scope}`),
    top('Most distinct text styles', (s) => Object.keys(s.textStyles).length, (s) => `${Object.keys(s.textStyles).length} text styles, ${s.distinctFontSizes} sizes, ${s.distinctColours} colours`),
    top('Most crowding', (s) => s.crowdedPairs.length, (s) => `${s.crowdedPairs.length} pairs closer than 8px, ${s.under44px} targets under 44px of ${s.interactive.length}`),
    top('Most cards above the fold', (s) => s.cardsAboveFold, (s) => `${s.cardsAboveFold} cards, ${s.sectionsAboveFold} sections`),
    top('Longest pages', (s) => (s.scope === 'page' ? s.pageHeight : 0), (s) => `${s.pageHeight}px (${round1(s.pageHeight / s.viewport.height)} viewports)`),
    '## Truncated or clipped text',
    table(['full text', 'screens', 'where (first)'], sorted(truncated).map(([k, v]) => [k, v.screens.size, [...v.screens][0]])),
    '',
  ]
  fs.writeFileSync(path.join(MEASUREMENTS, '_summary.md'), out.join('\n\n'))
  fail(problems)
}

function fail(problems: string[]) {
  if (problems.length) throw new Error(`The capture folder is not what it should be (${problems.length}):\n${problems.slice(0, 40).join('\n')}`)
}

function round1(n: number) {
  return Math.round(n * 10) / 10
}
