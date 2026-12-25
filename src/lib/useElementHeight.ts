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
    // Looked at in the next frame, so nothing is changed while the browser is still handing out sizes: a change made then comes out as the
    // "ResizeObserver loop" error.
    let frame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(measure)
    })
    observer.observe(node)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [node])
  return [setNode, height]
}

/** The window's height, kept up to date: what a sticky part is allowed a share of. */
export function useWindowHeight(): number {
  const [height, setHeight] = useState(() => (typeof window === 'undefined' ? 0 : window.innerHeight))
  useLayoutEffect(() => {
    const measure = () => setHeight(window.innerHeight)
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])
  return height
}
