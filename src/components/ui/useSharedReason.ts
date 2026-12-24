import { useLayoutEffect, useState, type RefObject } from 'react'

/**
 * Several blocked controls in one place give their reason once, under the main button. For one of the others, `text` is its reason: returns the id of
 * the main button's line with the same words in the same sheet (or on the page), or null when this one has to draw its own.
 */
export function useSharedReason(node: RefObject<HTMLElement | null>, text: string | null, ownId: string): string | null {
  const [id, setId] = useState<string | null>(null)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    if (text === null) {
      setId(null)
      return
    }
    const sheet = node.current?.closest('[data-modal-root]') ?? null
    const line = Array.from((sheet ?? document).querySelectorAll<HTMLElement>('[data-blocked-line]')).find(
      (el) => el.id !== ownId && el.dataset.blockedLine === text && el.closest('[data-modal-root]') === sheet
    )
    setId(line?.id ?? null)
    // After every drawing: the main button's line may have come or gone with no change here.
  })
  return id
}
