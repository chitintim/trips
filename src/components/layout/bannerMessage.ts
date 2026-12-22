/** What the banner says, most important first. Pure, so it can be tested without a DOM. */
export function bannerMessage(s: { offline: boolean; sessionEnded: boolean; slow: number }): string | null {
  if (s.offline) return "You're offline, so saving will fail until you're back."
  if (s.sessionEnded) return 'Your sign-in has ended. What you typed is still here.'
  if (s.slow > 0) return 'Still trying. This is taking longer than usual.'
  return null
}
