/** A step that replaces the screen: the keyboard and the screen reader go to its title, and the page starts at the top (review 161 MF4). */
import { useLayoutEffect, useRef } from 'react'
import { focusOn } from '../expenses/lib/focus'

export function useStepTitle(step: string | undefined) {
  const title = useRef<HTMLHeadingElement>(null)
  // In the same turn as the step is drawn: moved later, the focus could leave a box the person was already typing into, and their text was lost.
  useLayoutEffect(() => {
    if (step === undefined) return
    focusOn(title.current)
    window.scrollTo?.(0, 0)
  }, [step])
  return title
}
