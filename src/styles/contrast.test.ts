import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildAccentScale } from '../components/layout/tripAccent'
import { evaluate, hslToRgb, parseCss, ratio, resolveColor, themeVars, toHex } from '../../scripts/lib/contrast.mjs'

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
    expect(light['--text-accent']).not.toBe(dark['--text-accent'])
  })

  it('light muted text is the darkened #6b6257', () => {
    expect(themeVars(parseCss(css), 'light')['--text-muted']).toBe('#6b6257')
  })
})

describe('per-trip accent hues stay readable', () => {
  const rules = parseCss(css)
  const hues = Array.from({ length: 24 }, (_, i) => i * 15)

  for (const theme of ['light', 'dark'] as const) {
    const vars = themeVars(rules, theme)
    const surfaces = ['--surface-page', '--surface-raised'].map((t) => resolveColor(`var(${t})`, vars))

    it(`${theme}: accent text, tint and button colours pass at every hue`, () => {
      const problems: string[] = []
      for (const hue of hues) {
        const scale = buildAccentScale(hue)
        const trip = { ...vars }
        for (const [shade, value] of Object.entries(scale)) trip[`--color-accent-${shade}`] = value
        const text = resolveColor(`var(--text-accent)`, trip)
        for (const bg of surfaces) {
          const r = ratio(text, bg)
          if (r < 4.5) problems.push(`${theme} hue ${hue}: accent text ${toHex(text)} on ${toHex(bg)} = ${r.toFixed(2)}`)
        }
        const soft = resolveColor('var(--surface-accent-soft)', trip)
        for (const fg of ['--text-on-soft', '--text-accent-on-soft', '--text-secondary', '--text-muted']) {
          const r = ratio(resolveColor(`var(${fg})`, trip), soft)
          if (r < 4.5) problems.push(`${theme} hue ${hue}: ${fg} on accent tint = ${r.toFixed(2)}`)
        }
        const button = ratio([255, 255, 255], hslToRgb(...parseHsl(scale[600])))
        if (ratio([255, 255, 255], hslToRgb(...parseHsl(scale[700]))) < 4.5) problems.push(`${theme} hue ${hue}: white on accent-700`)
        if (button < 4.5) problems.push(`${theme} hue ${hue}: white on accent-600 = ${button.toFixed(2)}`)
      }
      expect(problems).toEqual([])
    })
  }
})

function parseHsl(v: string): [number, number, number] {
  const m = v.match(/hsl\(([\d.]+) ([\d.]+)% ([\d.]+)%\)/)!
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}
