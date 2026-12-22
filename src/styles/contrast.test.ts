import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { TRIP_HUES } from '../lib/tripColour'
import {
  TRIP_SETS, cascadeVars, checkTripTiles, deltaE, describeTripTiles, evaluate, parseCss, themeVars,
} from '../../scripts/lib/contrast.mjs'

const css = readFileSync(new URL('../index.css', import.meta.url), 'utf8')
const tilesCss = readFileSync(new URL('./trip-tiles.css', import.meta.url), 'utf8')

/** The two sets as approved. */
const SETS = {
  cool: {
    light: ['206 78% 43%', '240 78% 18%', '266 58% 59%', '240 6% 40%', '336 84% 18%', '330 72% 49%'],
    dark: ['204 82% 41%', '222 68% 31%', '262 48% 58%', '238 6% 40%', '336 34% 28%', '330 54% 50%'],
  },
  wide: {
    light: ['206 76% 43%', '226 82% 27%', '304 42% 50%', '24 70% 42%', '336 84% 20%', '60 82% 26%'],
    dark: ['206 76% 43%', '232 40% 32%', '288 34% 52%', '24 60% 43%', '336 56% 29%', '60 64% 27%'],
  },
}

describe('design token contrast (src/index.css)', () => {
  it('every text, status and tint pair meets its WCAG ratio in light and dark', () => {
    const { failures, results } = evaluate(css)
    const detail = failures.map((f) => `${f.theme} ${f.fg} on ${f.bg}: ${f.ratio.toFixed(2)} < ${f.min} (${f.why})`)
    expect(detail).toEqual([])
    // Guard against the check silently measuring nothing.
    expect(results.length).toBeGreaterThan(80)
    expect(new Set(results.map((r) => r.theme))).toEqual(new Set(['light', 'dark']))
  })

  it('measures what the CSS says: a muddy muted-text token fails the check', () => {
    const broken = css.split('--text-muted: #6b6257;').join('--text-muted: #aca397;')
    const { failures } = evaluate(broken)
    expect(failures.some((f) => f.fg === '--text-muted' && f.theme === 'light')).toBe(true)
  })

  it('defines both themes for every status and tint token', () => {
    const rules = parseCss(css)
    const light = themeVars(rules, 'light')
    const dark = themeVars(rules, 'dark')
    for (const token of [
      '--text-danger',
      '--text-success',
      '--text-warn',
      '--surface-warn-soft',
      '--surface-danger-soft',
      '--surface-success-soft',
    ]) {
      expect(light[token], `${token} (light)`).toBeTruthy()
      expect(dark[token], `${token} (dark)`).toBeTruthy()
    }
    // The money colours really do change between themes.
    expect(light['--text-danger']).not.toBe(dark['--text-danger'])
    expect(light['--text-success']).not.toBe(dark['--text-success'])
    expect(light['--text-action']).not.toBe(dark['--text-action'])
  })

  it('light muted text is the darkened #6b6257', () => {
    expect(themeVars(parseCss(css), 'light')['--text-muted']).toBe('#6b6257')
  })
})

describe('trip colours on the date tile (src/styles/trip-tiles.css)', () => {
  const rules = parseCss(tilesCss)

  it('has one token for each number in tripColour, with the approved value, however the theme and the set are chosen', () => {
    for (const set of TRIP_SETS) {
      for (const system of ['light', 'dark'] as const) {
        for (const root of ['', 'light', 'dark'] as const) {
          const vars = cascadeVars(rules, { system, root, set })
          expect(Object.keys(vars).sort(), `${set}`).toEqual(TRIP_HUES.map((n) => `--trip-${n}`))
          expect(TRIP_HUES.map((n) => vars[`--trip-${n}`]), `${set}, system ${system}, class "${root}"`).toEqual(SETS[set][root || system].map((v) => `hsl(${v})`))
        }
      }
    }
  })

  it('the page chooses the cool set', () => {
    expect(readFileSync(new URL('../../index.html', import.meta.url), 'utf8')).toContain('<html lang="en" data-trip-set="cool">')
  })

  it('keeps every rule in both sets and both themes', () => {
    const { failures, summary } = checkTripTiles(css, tilesCss)
    console.log(describeTripTiles(summary).join('\n'))
    expect(failures.map((f) => `${f.set} ${f.theme} ${f.what}: ${f.value.toFixed(2)} < ${f.min}`)).toEqual([])
    expect(summary).toHaveLength(4)
    // Only terracotta, only in light, is measured against the lower floor.
    expect(summary.filter((s) => s.excepted).map((s) => `${s.set} ${s.theme} ${s.excepted?.tile}`)).toEqual(['wide light --trip-4'])
  })

  it('measures what the file says: a tile moved to its neighbour fails, and so does terracotta on the warning brown', () => {
    const moved = (from: string, to: string) => checkTripTiles(css, tilesCss.split(`hsl(${from})`).join(`hsl(${to})`)).failures
    // cool: violet becomes slate
    expect(moved(SETS.cool.light[2], SETS.cool.light[3]).some((f) => f.set === 'cool' && f.theme === 'light' && f.what === '--trip-3 and --trip-4')).toBe(true)
    // wide, dark: orchid becomes plum
    expect(moved(SETS.wide.dark[2], SETS.wide.dark[4]).some((f) => f.set === 'wide' && f.theme === 'dark' && f.what === '--trip-3 and --trip-5')).toBe(true)
    const brown = themeVars(parseCss(css), 'light')['--text-warn']
    const onBrown = checkTripTiles(css, tilesCss.split(`hsl(${SETS.wide.light[3]})`).join(brown)).failures
    expect(onBrown.some((f) => f.what === '--trip-4 and --text-warn' && f.min === 14)).toBe(true)
  })

  it('measures colour difference as published (Sharma test pairs, to the eye)', () => {
    expect(deltaE([0, 0, 0], [0, 0, 0])).toBe(0)
    expect(deltaE([0, 0, 0], [255, 255, 255])).toBeCloseTo(100, 0)
    expect(deltaE([255, 0, 0], [0, 255, 0])).toBeCloseTo(86.6, 0)
  })
})
