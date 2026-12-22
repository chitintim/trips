import { describe, expect, it } from 'vitest'
import { TOAST_ANIMATION_CLASSES, TOAST_CONTAINER_CLASSES } from './toastLayout'

describe('toast layout', () => {
  it('sits above the bottom bar and the home bar on phones, and bottom-right from sm', () => {
    expect(TOAST_CONTAINER_CLASSES).toContain('bottom-[calc(var(--nav-h)+env(safe-area-inset-bottom)+12px)]')
    expect(TOAST_CONTAINER_CLASSES).toContain('sm:bottom-4')
    expect(TOAST_CONTAINER_CLASSES).not.toMatch(/(^|\s)top-/)
  })

  it('fades in', () => {
    expect(TOAST_ANIMATION_CLASSES).toContain('fable-toast-in')
  })
})
