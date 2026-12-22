import { useLayoutEffect, useState } from 'react'

/**
 * The height of an element, kept up to date as it changes (long names, text size, rotation). Pass the first value as its `ref`.
 * Used to tell sticky sub-headers how far down the sticky header above them reaches.
 */
export function useElementHeight(): [(node: HTMLElement | null) => void, number] {
  const [node, setNode] = useState<HTMLElement | null>(null)
  const [height, setHeight] = useState(0)
  useLayoutEffect(() => {
    if (!node) return
    const measure = () => setHeight(node.getBoundingClientRect().height)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [node])
  return [setNode, height]
}
