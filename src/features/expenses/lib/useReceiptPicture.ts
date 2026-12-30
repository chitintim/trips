import { useCallback, useEffect, useRef, useState } from 'react'
import { getReceiptUrl } from '../../../lib/receiptUpload'
import { useOnline } from '../../../lib/useOnline'

/** How long a receipt may take before a small picture of it stops looking as if it were about to arrive. */
export const RECEIPT_WAIT_MS = 15_000

export interface ReceiptPicture {
  /** A signed link to the file, once there is one. */
  url: string | null
  /** A browser cannot be relied on to draw a PDF in an image, so none is tried. */
  isPdf: boolean
  /** No link could be had, or the browser could not draw the picture. */
  failed: boolean
  /** RECEIPT_WAIT_MS have gone by. It may still arrive. */
  slow: boolean
  /** The picture is drawn. */
  loaded: boolean
  onLoad: () => void
  onError: () => void
  retry: () => void
}

interface State {
  key: string
  url: string | null
  failed: boolean
  slow: boolean
  loaded: boolean
}

/** One stored receipt (its storage path) as something to show: the link, whether it failed, and a way to try again. */
export function useReceiptPicture(path: string): ReceiptPicture {
  const [attempt, setAttempt] = useState(0)
  const key = `${attempt}:${path}`
  const fresh: State = { key, url: null, failed: false, slow: false, loaded: false }
  const [state, setState] = useState<State>(fresh)
  // What was learnt about another path, or an earlier attempt, says nothing about this one.
  const now = state.key === key ? state : fresh

  const patch = useCallback(
    (change: Partial<State>) => setState((s) => ({ ...(s.key === key ? s : { key, url: null, failed: false, slow: false, loaded: false }), ...change })),
    [key]
  )

  useEffect(() => {
    let cancelled = false
    const timer = window.setTimeout(() => !cancelled && patch({ slow: true }), RECEIPT_WAIT_MS)
    // Another go after a failure asks for a new link: the kept one may be what failed.
    ;(attempt > 0 ? getReceiptUrl(path, { fresh: true }) : getReceiptUrl(path))
      .then((url) => !cancelled && patch({ url }))
      .catch(() => !cancelled && patch({ failed: true }))
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [path, attempt, patch])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])

  // A picture that was missed for want of a connection is asked for again when there is one.
  const online = useOnline()
  const wasOnline = useRef(online)
  const missed = now.failed || (now.slow && !now.loaded)
  useEffect(() => {
    if (online && !wasOnline.current && missed) retry()
    wasOnline.current = online
  }, [online, missed, retry])

  return {
    url: now.url,
    isPdf: /\.pdf(\?|$)/i.test(path),
    failed: now.failed,
    slow: now.slow,
    loaded: now.loaded,
    onLoad: useCallback(() => patch({ loaded: true }), [patch]),
    onError: useCallback(() => patch({ failed: true }), [patch]),
    retry,
  }
}
