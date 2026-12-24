import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useClearOfFoot } from '../../../components/ui/useClearOfFoot'
import { useElementHeight, useWindowHeight } from '../../../lib/useElementHeight'

/**
 * The foot of the two claim screens, fixed over the foot of the window, and never over what has the keyboard: the page scrolls a focused control
 * to above it. The sheet's rule says when it is too big to stay there (Modal): over half the window, 42% with the text enlarged. Then it is simply
 * the end of the page. Give the page's padding for it `has-[[data-pinned-foot=unpinned]]:pb-4`.
 */
export function ClaimFoot({ className = '', children }: { className?: string; children: ReactNode }) {
  const [measure, height] = useElementHeight()
  const [foot, setFoot] = useState<HTMLDivElement | null>(null)
  const windowHeight = useWindowHeight()
  const setNode = useCallback(
    (node: HTMLDivElement | null) => {
      measure(node)
      setFoot(node)
    },
    [measure]
  )
  const [enlarged, setEnlarged] = useState(false)
  useEffect(() => {
    setEnlarged(parseFloat(getComputedStyle(document.documentElement).fontSize) >= 20)
  }, [height, windowHeight])
  const pinned = height + (enlarged ? 16 : 0) <= windowHeight * (enlarged ? 0.42 : 0.5)

  useClearOfFoot(pinned ? foot : null, height)

  return (
    <div
      ref={setNode}
      data-pinned-foot={pinned ? 'pinned' : 'unpinned'}
      className={`border-t border-[var(--border-subtle)] bg-[var(--surface-bar)] px-4 pb-safe ${pinned ? 'fixed inset-x-0 bottom-0 z-20' : '-mx-4'} ${className}`.trim()}
    >
      {children}
    </div>
  )
}
