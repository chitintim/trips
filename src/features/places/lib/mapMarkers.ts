/**
 * Day-color palette for itinerary markers/polylines. Cycles for trips longer
 * than the palette (uncommon, but graceful). Chosen from the accent-safe
 * categorical set (distinguishable in both light/dark, not reliant on the
 * per-trip accent hue since that would clash with same-hue markers).
 */
export const DAY_COLORS = [
  '#2563eb', // blue
  '#dc2626', // red
  '#16a34a', // green
  '#d97706', // amber
  '#9333ea', // purple
  '#0891b2', // cyan
  '#db2777', // pink
  '#65a30d', // lime
  '#ea580c', // orange
  '#4f46e5', // indigo
]

export function colorForDayIndex(index: number): string {
  return DAY_COLORS[index % DAY_COLORS.length]
}
