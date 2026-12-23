/** What the banner says, most important first. Pure, so it can be tested without a DOM. */
export function bannerMessage(s: { offline: boolean; sessionEnded: boolean; slow: number; savedAt?: number | null; now?: number }): string | null {
  const saved = s.savedAt ?? null
  if (s.offline) return saved === null ? 'No signal. What you see may be out of date.' : `No signal. This is your saved copy from ${savedWhen(saved, s.now)}.`
  if (s.sessionEnded) return 'Your sign-in has ended. What you typed is still here.'
  if (saved !== null) return `Getting the latest. This is your copy from ${savedWhen(saved, s.now)}.`
  if (s.slow > 0) return 'Still trying. This is taking longer than usual.'
  return null
}

/** "09:12" today, "Mon 25 Jan, 09:12" on another day, both on this phone's clock. */
export function savedWhen(at: number, now: number = Date.now()): string {
  const d = new Date(at)
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  if (d.toDateString() === new Date(now).toDateString()) return time
  const day = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '')
  return `${day}, ${time}`
}
