import type { CSSProperties } from 'react'

/**
 * Per-trip accent hue support.
 *
 * The design system's accent scale lives on CSS custom properties
 * (--color-accent-50 … --color-accent-950, see src/index.css). Setting
 * those same variable names on a `[data-trip-accent]` ancestor (e.g. the
 * trip page root) re-themes every `bg-accent-*` / `text-accent-*` /
 * `border-accent-*` utility beneath it — no per-component changes needed.
 *
 * Today there's no `accent_hue` column on `trips` yet (schema owned by the
 * Foundation workstream), so the hue is derived deterministically from the
 * trip id. Once a real column exists, pass it as `hue` and this keeps
 * working unchanged — same contract, real data instead of a hash.
 */

export interface TripAccentScale {
  50: string
  100: string
  200: string
  300: string
  400: string
  500: string
  600: string
  700: string
  800: string
  900: string
  950: string
}

/** Deterministic 0-359 hue from any stable string (trip id, name, etc). */
export function hueFromSeed(seed: string): number {
  let hash = 0
  for (let i = 0; i < seed.length; i++) {
    hash = (hash << 5) - hash + seed.charCodeAt(i)
    hash |= 0
  }
  return Math.abs(hash) % 360
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const sat = s / 100
  const light = l / 100
  const k = (n: number) => (n + h / 30) % 12
  const a = sat * Math.min(light, 1 - light)
  const f = (n: number) => light - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  return [f(0) * 255, f(8) * 255, f(4) * 255]
}

function luminance([r, g, b]: [number, number, number]): number {
  const lin = (c: number) => {
    const v = c / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

/** WCAG contrast of white text on an hsl colour. */
export function whiteContrast(hue: number, sat: number, light: number): number {
  return 1.05 / (luminance(hslToRgb(hue, sat, light)) + 0.05)
}

/**
 * Lightness (not above `start`) at which white text on this hue reaches
 * `minWhiteRatio`. The same lightness looks very different per hue (yellow and
 * green are far brighter than blue), so a fixed curve gave white-on-accent
 * buttons of 3.8:1 at some hues.
 */
function darkenForWhiteText(hue: number, sat: number, start: number, minWhiteRatio: number): number {
  let l = start
  while (l > 8 && whiteContrast(hue, sat, l) < minWhiteRatio) l -= 1
  return l
}

/**
 * Build a full accent scale (lightness/saturation curve matched to the
 * default teal token scale) for an arbitrary hue. The 500/600/700 steps carry
 * white button text, so each is darkened until it passes (3.2 / 4.6 / 6:1).
 * Text accents read the scale through --text-accent (src/index.css): step 700
 * on light surfaces and step 300 on dark ones, which stay at 4.5:1 or better
 * for every hue (asserted in src/styles/contrast.test.ts).
 */
export function buildAccentScale(hue: number): TripAccentScale {
  const s = (l: number, sat: number) => `hsl(${hue} ${sat}% ${l}%)`
  return {
    50: s(96, 55),
    100: s(91, 55),
    200: s(83, 50),
    300: s(70, 45),
    400: s(56, 42),
    500: s(darkenForWhiteText(hue, 55, 42, 3.2), 55),
    600: s(darkenForWhiteText(hue, 55, 34, 4.6), 55),
    700: s(darkenForWhiteText(hue, 50, 28, 6), 50),
    800: s(23, 45),
    900: s(19, 42),
    950: s(12, 40),
  }
}

/**
 * CSS custom property object suitable for spreading onto a `style` prop,
 * e.g. `<div data-trip-accent style={getTripAccentStyle(trip.id)}>`.
 */
export function getTripAccentStyle(seedOrHue: string | number): CSSProperties {
  const hue = typeof seedOrHue === 'number' ? seedOrHue : hueFromSeed(seedOrHue)
  const scale = buildAccentScale(hue)
  return Object.fromEntries(
    Object.entries(scale).map(([shade, value]) => [`--color-accent-${shade}`, value])
  ) as CSSProperties
}
