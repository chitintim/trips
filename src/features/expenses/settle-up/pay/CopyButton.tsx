import { useEffect, useRef, useState } from 'react'
import { Button } from '../../../../components/ui'
import { copyText } from './copy'

export interface CopyButtonProps {
  text: string
  /** What the button says, e.g. "Copy FPS ID". */
  label: string
  /** Also run on the tap (to remember that a payment was started). */
  onCopy?: () => void
}

/** A copy button that shows "Copied" on itself (and says so to screen readers). */
export function CopyButton({ text, label, onCopy }: CopyButtonProps) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  return (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      fullWidth
      onClick={() => {
        onCopy?.()
        void copyText(text).then((ok) => {
          setState(ok ? 'copied' : 'failed')
          clearTimeout(timer.current)
          timer.current = setTimeout(() => setState('idle'), 3000)
        })
      }}
    >
      <span aria-live="polite">{state === 'copied' ? 'Copied' : state === 'failed' ? "Couldn't copy" : label}</span>
    </Button>
  )
}
