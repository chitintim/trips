/** My own payment's payee and amount stay on screen while its pay buttons are (142 6.2), unless the block is too tall to stick (stickiness). */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { maySitStuck } from '../../../../lib/stickiness'

export function StickyPayee({ stick, children }: { stick: boolean; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState(0)
  useLayoutEffect(() => {
    const own = box.current
    if (!own || !stick) return
    const measure = () => setHeight(own.offsetHeight)
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [stick])
  const stuck = stick && maySitStuck(height, 0, typeof window === 'undefined' ? 0 : window.innerHeight)
  return (
    <div ref={box} data-payee="" className={stuck ? 'sticky top-0 z-10 bg-[var(--surface-raised)]' : undefined}>
      {children}
    </div>
  )
}
