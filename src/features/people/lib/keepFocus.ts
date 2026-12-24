/**
 * Focus never ends up on the page itself after somebody uses a control. A button that is disabled while it saves, or that is replaced by the next step, drops
 * it there, and a keyboard or screen reader user is then at the top with nothing said. These send it to the next thing, once React has drawn it.
 */
import { useEffect, useRef } from 'react'

const lost = () => {
  const at = document.activeElement
  return !at || at === document.body || at === document.documentElement || at.matches(':disabled')
}

/** WebKit takes focus off a button that was disabled some time after the fact: look again. */
const LOOK_AFTER_MS = [0, 60, 250, 700, 1500]

/** The looks still to come: a later use of a control replaces them, so that an old one never pulls focus back. */
let pending: Array<ReturnType<typeof setTimeout>> = []

/** Focuses `target()` if, after the screen has been redrawn, focus is nowhere. */
export function keepFocus(target: () => HTMLElement | null | undefined): void {
  pending.forEach(clearTimeout)
  pending = LOOK_AFTER_MS.map((after) =>
    setTimeout(() => {
      if (lost()) target()?.focus()
    }, after),
  )
}

/** Call as a save starts, from the control that started it; call what it returns if the save fails, to put focus back. */
export function rememberFocus(): () => void {
  pending.forEach(clearTimeout)
  const was = document.activeElement as HTMLElement | null
  return () => keepFocus(() => (was?.isConnected ? was : null))
}

/** The title of the sheet on top. */
export function sheetTitle(): HTMLElement | null {
  const sheets = document.querySelectorAll('[role="dialog"]')
  return sheets[sheets.length - 1]?.querySelector<HTMLElement>('h2') ?? null
}

/** For a sheet that goes from step to step: the new step's title takes focus when the button that was used has gone. */
export function useStepFocus(step: string | null): void {
  const before = useRef(step)
  useEffect(() => {
    if (before.current === step) return
    const first = before.current === null
    before.current = step
    if (!first) keepFocus(sheetTitle)
  }, [step])
}
