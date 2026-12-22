import type { CSSProperties } from 'react'

/**
 * A trip's own colour marks which trip you are in, and appears on its date tile only (components/ui/DateTile). Buttons, links, tabs and tints use
 * --action. Six fixed hues, all clear of the red, amber and green that mean something; which one a trip gets follows from its id.
 */
export const TRIP_HUES = [205, 225, 250, 275, 305, 330] as const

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
  return { '--trip-h': tripHue(seed) } as CSSProperties
}
