import { useEffect, useRef, useState } from 'react'
import { copyText } from '../../../lib/share/copyText'
import { Button } from '../Button'

export interface CopyTextProps {
  text: string
  /** What is copied, for screen readers: "address", "Wi-Fi password". The button itself says "Copy". */
  what: string
  /** Also run on the tap. */
  onCopy?: () => void
}

/** A small "Copy" beside a fact (an address, a reference). It turns into "Copied" and says so. Copies nothing but `text`. */
export function CopyText({ text, what, onCopy }: CopyTextProps) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  return (
    <Button
      variant="quiet"
      size="sm"
      className="shrink-0"
      aria-label={state === 'idle' ? `Copy ${what}` : undefined}
      onClick={() => {
        onCopy?.()
        void copyText(text).then((ok) => {
          setState(ok ? 'copied' : 'failed')
          clearTimeout(timer.current)
          timer.current = setTimeout(() => setState('idle'), 3000)
        })
      }}
    >
      <span aria-live="polite">{state === 'copied' ? 'Copied' : state === 'failed' ? "Couldn't copy" : 'Copy'}</span>
    </Button>
  )
}
