import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { TRIP_HUES } from '../lib/tripColour'
import { deltaE, evaluate, parseCss, ratio, resolveColor, themeVars } from '../../scripts/lib/contrast.mjs'

const css = readFileSync(new URL('../index.css', import.meta.url), 'utf8')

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
      '--text-accent',
      '--surface-accent-soft',
      '--surface-warn-soft',
      '--surface-danger-soft',
      '--surface-success-soft',
      '--text-on-soft',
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

describe('trip colours on the date tile', () => {
  const rules = parseCss(css)
  const tileColours = (theme: 'light' | 'dark') => {
    const vars = themeVars(rules, theme)
    return TRIP_HUES.map((hue) => ({ hue, rgb: resolveColor(`var(--trip-${hue})`, vars) }))
  }
  // What the tile must not be mistaken for: the action colour and every status colour (owed, owe, warning, danger, success).
  const TAKEN = ['--action', '--action-pressed', '--text-action', '--danger', '--text-danger', '--text-warn', '--text-success', '--text-primary']

  it('there is one token for each hue in tripColour, and white passes on each, light and dark', () => {
    for (const theme of ['light', 'dark'] as const) {
      expect(Object.keys(themeVars(rules, theme)).filter((k) => /^--trip-\d+$/.test(k)).sort()).toEqual(TRIP_HUES.map((h) => `--trip-${h}`).sort())
      for (const { hue, rgb } of tileColours(theme)) expect(ratio([255, 255, 255], rgb), `hue ${hue} ${theme}`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('every pair of trip colours is at least CIEDE2000 20 apart', () => {
    for (const theme of ['light', 'dark'] as const) {
      const tiles = tileColours(theme)
      tiles.forEach((a, i) => tiles.slice(i + 1).forEach((b) => expect(deltaE(a.rgb, b.rgb), `${a.hue} and ${b.hue}, ${theme}`).toBeGreaterThanOrEqual(20)))
    }
  })

  it('every trip colour is at least CIEDE2000 25 from the action colour and the status colours, in both themes', () => {
    const themes = ['light', 'dark'] as const
    for (const tileTheme of themes) {
      for (const theme of themes) {
        const vars = themeVars(rules, theme)
        for (const token of TAKEN) {
          const other = resolveColor(`var(${token})`, vars)
          for (const { hue, rgb } of tileColours(tileTheme)) expect(deltaE(rgb, other), `${hue} (${tileTheme}) and ${token} (${theme})`).toBeGreaterThanOrEqual(25)
        }
      }
    }
  })

  it('measures colour difference as published (Sharma test pairs, to the eye)', () => {
    expect(deltaE([0, 0, 0], [0, 0, 0])).toBe(0)
    expect(deltaE([0, 0, 0], [255, 255, 255])).toBeCloseTo(100, 0)
    expect(deltaE([255, 0, 0], [0, 255, 0])).toBeCloseTo(86.6, 0)
  })
})
