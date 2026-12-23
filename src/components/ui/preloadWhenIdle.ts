/** Fetches, one after another, once the browser has nothing else to do. Nothing is fetched offline or when data saving is on. */
export function preloadWhenIdle(parts: Array<{ preload: () => Promise<void> }>, delayMs = 2000): () => void {
  let stopped = false
  let idle: number | undefined
  const run = async () => {
    const saving = (navigator as { connection?: { saveData?: boolean } }).connection?.saveData
    for (const part of parts) {
      if (stopped || saving || !navigator.onLine) return
      await part.preload()
    }
  }
  const timer = setTimeout(() => {
    if (window.requestIdleCallback) idle = window.requestIdleCallback(() => void run(), { timeout: 2000 })
    else void run()
  }, delayMs)
  return () => {
    stopped = true
    clearTimeout(timer)
    if (idle !== undefined) window.cancelIdleCallback?.(idle)
  }
}
