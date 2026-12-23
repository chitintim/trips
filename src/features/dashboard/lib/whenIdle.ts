/** Runs `work` when the page has nothing better to do (Safari has no requestIdleCallback: after a short wait). Returns the way to cancel. */
export function whenIdle(work: () => void): () => void {
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(work, { timeout: 4000 })
    return () => window.cancelIdleCallback(id)
  }
  const id = window.setTimeout(work, 2000)
  return () => window.clearTimeout(id)
}
