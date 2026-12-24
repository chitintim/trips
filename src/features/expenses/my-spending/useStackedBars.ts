import { useLayoutEffect, useState } from 'react'

/** The least a bar may be drawn beside its figures and still say anything, in pixels. */
const SHORTEST_BAR = 32

/** How wide an element's words are on one line, however they are drawn now. */
function wordsWidth(el: Element): number {
  const range = document.createRange()
  range.selectNodeContents(el)
  return [...(range.getClientRects?.() ?? [])].reduce((sum, r) => sum + r.width, 0)
}

/**
 * For bars drawn between a label and a figure: whether the longest of each leave no room for the bar (large text, a long sum). Then the bar goes
 * under its row, so no figure is ever cut off. Every row changes together, so the bars stay on one scale.
 * Mark the two with `data-part="label"` and `data-part="amount"`; `floor` is the width of their columns when the words are shorter, in rem.
 */
export function useStackedBars(floor: { label: number; amount: number } = { label: 0, amount: 0 }): [(node: HTMLElement | null) => void, boolean] {
  const [list, setList] = useState<HTMLElement | null>(null)
  const [stacked, setStacked] = useState(false)
  useLayoutEffect(() => {
    if (!list) return
    const measure = () => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
      const widest = (part: 'label' | 'amount') => Math.max(floor[part] * rem, ...[...list.querySelectorAll(`[data-part="${part}"]`)].map(wordsWidth))
      // The row's two gaps of 0.5rem.
      setStacked(list.clientWidth > 0 && widest('label') + widest('amount') + rem + SHORTEST_BAR > list.clientWidth)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(list)
    return () => observer.disconnect()
  })
  return [setList, stacked]
}
