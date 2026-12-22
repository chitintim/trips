import type { CSSProperties } from 'react'
import '../styles/trip-tiles.css'

/**
 * A trip's own colour marks which trip you are in, and appears on its date tile only (components/ui/DateTile); the category ring borrows the same
 * six. Buttons, links, tabs and tints use --action. Which one a trip gets follows from its id. The numbers are tile numbers, not hues: tile n is
 * the token `--trip-<n>` in src/styles/trip-tiles.css, which holds two sets of colours, light and dark (use `var(--trip-<n>)`, never a colour of
 * your own, or two of them look alike).
 */
export const TRIP_HUES = [1, 2, 3, 4, 5, 6] as const

/** A stable non-negative number from any string (trip id, invitation seed). */
export function hashSeed(seed: string): number {
  let hash = 0
  for (let i = 0; i < seed.length; i++) {
    hash = (hash << 5) - hash + seed.charCodeAt(i)
    hash |= 0
  }
  return Math.abs(hash)
}

/** The trip's tile number, 1 to 6. */
export function tripHue(seed: string): number {
  return TRIP_HUES[(hashSeed(seed) % 360) % TRIP_HUES.length]
}

/** For the element that also has `data-trip-hue`: src/index.css works out --trip there. */
export function tripHueStyle(seed: string): CSSProperties {
  const hue = tripHue(seed)
  return { '--trip-tile': `var(--trip-${hue})` } as CSSProperties
}
