import type { CSSProperties } from 'react'

/**
 * A trip's own colour marks which trip you are in, and appears on its date tile only (components/ui/DateTile). Buttons, links, tabs and tints use
 * --action. Six fixed colours, told apart at a glance and all clear of the action colour and of the red, amber and green that mean something; which
 * one a trip gets follows from its id. A colour is named by its hue; its saturation and lightness are its own, in the token `--trip-<hue>` in
 * src/index.css (use `var(--trip-<hue>)`, never a fixed saturation and lightness, or two of them look alike).
 */
export const TRIP_HUES = [212, 222, 262, 266, 320, 324] as const

/** A stable non-negative number from any string (trip id, invitation seed). */
export function hashSeed(seed: string): number {
  let hash = 0
  for (let i = 0; i < seed.length; i++) {
    hash = (hash << 5) - hash + seed.charCodeAt(i)
    hash |= 0
  }
  return Math.abs(hash)
}

export function tripHue(seed: string): number {
  return TRIP_HUES[(hashSeed(seed) % 360) % TRIP_HUES.length]
}

/** For the element that also has `data-trip-hue`: src/index.css works out --trip there. */
export function tripHueStyle(seed: string): CSSProperties {
  const hue = tripHue(seed)
  return { '--trip-h': hue, '--trip-tile': `var(--trip-${hue})` } as CSSProperties
}
