/** The two parts of the join page that depend on the size of the window or of the words (142, 5.4). */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '../../components/ui'
import { useClearOfFoot } from '../../components/ui/useClearOfFoot'
import { maySitStuck } from '../../lib/stickiness'

/**
 * Who can see your details, and the button: on a phone it stays at the bottom of the window while the card is read, so the action is never
 * below the fold. Pinned only while it is at most a quarter of the window; from 768px it is simply the end of the card.
 */
export function JoinFoot({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pinned, setPinned] = useState(true)
  const [height, setHeight] = useState(0)
  const [node, setNode] = useState<HTMLDivElement | null>(null)
  // "Read more", and anything else above the foot, is never left under it when it takes the keyboard.
  useClearOfFoot(pinned ? node : null, height)
  useEffect(() => {
    const foot = ref.current
    if (!foot) return
    setNode(foot)
    const measure = () => {
      const tall = foot.getBoundingClientRect().height
      setHeight(tall)
      setPinned(maySitStuck(tall, 0, window.innerHeight))
    }
    measure()
    window.addEventListener('resize', measure)
    const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    sizes?.observe(foot)
    return () => {
      window.removeEventListener('resize', measure)
      sizes?.disconnect()
    }
  }, [])
  return (
    <div
      ref={ref}
      data-join-foot=""
      className={`-mx-4 -mb-4 mt-3 space-y-3 rounded-b-card border-t border-[var(--border-subtle)] bg-[var(--surface-bar)] px-4 pt-3 pb-[max(env(safe-area-inset-bottom),16px)] ${pinned ? 'max-md:sticky max-md:bottom-0' : ''}`}
    >
      {children}
    </div>
  )
}

/** Lines of the message shown before it is folded, and the lines shown of a folded one. */
const SHOWN_WHOLE_UP_TO = 6

/** The organiser's own words. Over six lines: four of them and "Read more". */
export function OrganiserMessage({ from, message }: { from: string; message: string }) {
  const ref = useRef<HTMLParagraphElement>(null)
  const [long, setLong] = useState(false)
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => {
    const text = ref.current
    if (!text) return
    // scrollHeight is the whole text's, cut or not.
    const measure = () => setLong(Math.round(text.scrollHeight / parseFloat(getComputedStyle(text).lineHeight)) > SHOWN_WHOLE_UP_TO)
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [message])
  return (
    <div>
      <h2 className="break-words text-body font-semibold text-[var(--text-primary)]">From {from}</h2>
      {/* design-ok: a long message is cut to four lines, and "Read more" under it opens the rest in place */}
      <p ref={ref} className={`whitespace-pre-line break-words text-body text-[var(--text-secondary)] ${long && !open ? 'line-clamp-4' : ''}`}>
        {message}
      </p>
      {long && (
        <Button type="button" variant="quiet" size="sm" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          Read more
        </Button>
      )}
    </div>
  )
}
