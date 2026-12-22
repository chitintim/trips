import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { TRIP_HUES } from '../lib/tripColour'
import { evaluate, hslToRgb, parseCss, ratio, themeVars } from '../../scripts/lib/contrast.mjs'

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
  // The hue is set per trip, so the CSS rule holds a var() the checker cannot resolve: read its saturation and lightness and try all six hues.
  const tiles = [...css.matchAll(/--trip: hsl\(var\(--trip-h\) ([\d.]+)% ([\d.]+)%\)/g)].map((m) => [Number(m[1]), Number(m[2])] as const)

  it('white text passes on every trip colour, light and dark', () => {
    expect(tiles.length).toBe(3) // light, dark by OS setting, dark by class
    for (const [s, l] of tiles) for (const hue of TRIP_HUES) expect(ratio([255, 255, 255], hslToRgb(hue, s, l)), `hue ${hue} ${s}% ${l}%`).toBeGreaterThanOrEqual(4.5)
  })
})
