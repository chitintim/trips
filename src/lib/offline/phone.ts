/** What this phone will and will not hold on to, for the saved copies and for what is waiting on it to be sent. */

/** Opened from the Home Screen (or installed): Safari's seven-day clean-up leaves such an app alone. */
export function isInstalled(): boolean {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  )
}

/** An iPhone or iPad. An iPad asking for the desktop site calls itself a Mac, and only its touch screen says otherwise. */
export function isIos(): boolean {
  const ua = navigator.userAgent
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
}

/**
 * Safari in a tab, on an iPhone, iPad or Mac: it deletes what a site stored after seven days of Safari use without a visit
 * (webkit.org/tracking-prevention). Not a site added to the Home Screen or Dock. Other browsers are left out: the sentence names Safari. On a Mac
 * they say "Chrome" and the like beside "Safari/", or leave out "Version/".
 */
export function isSafariTab(): boolean {
  const ua = navigator.userAgent
  if (!/Safari\//.test(ua) || isInstalled()) return false
  if (isIos()) return !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(ua)
  return /Macintosh/.test(ua) && /Version\//.test(ua) && !/Chrome|Chromium|Edg|OPR/.test(ua)
}

/** Firefox puts the request to the person as a question. Safari and Chromium answer it themselves (MDN, storage quotas and eviction). */
const browserAsksThePerson = () => /Firefox\//.test(navigator.userAgent)

const asked = new Set<'copy' | 'unsent'>()

/**
 * Asks the browser not to throw this site's storage away when the phone is short of space. Once per page load for each reason, and the answer
 * changes nothing the app says: a yes does not stop Safari's seven-day clean-up in a tab.
 *   'unsent' - something has just been kept here that exists nowhere else. The person has just tapped to keep it.
 *   'copy'   - a saved copy was written, which nobody asked for: only where the browser will not put a question on the screen.
 */
export function askToPersist(why: 'copy' | 'unsent'): void {
  if (asked.has(why)) return
  try {
    if (why === 'copy' && browserAsksThePerson()) return
    asked.add(why)
    void navigator.storage?.persist?.().catch(() => false)
  } catch {
    // No such thing here, or it refuses to be asked: what was kept is kept either way.
  }
}
