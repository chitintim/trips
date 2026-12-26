/**
 * One thing WebKit says that is not a fault of the app. When a page is being left, what its script still asks of the server is refused before it is
 * sent, and WebKit reports each such request as a page error: "Fetch API cannot load <address> due to access control checks." (A request already on
 * its way is cancelled and says nothing.) Which of the app's reads happen to start in that instant is chance, so a test that reads page errors
 * failed now and then, on a slow machine, for leaving a page.
 *
 * Only this is let through: those words, for the backend's address or the app's own (a part of the app, or the page itself, asked for in the same
 * instant), while a navigation the test itself started is leaving the old page (from the
 * request for the new document until the new document is there). The same words at any other time, a navigation the app started, and every other
 * error are failures as before.
 */
import type { Page } from '@playwright/test'
import { APP_URL, SUPABASE_URL } from './env'

// Playwright splits the sentence at its first colon into the error's name and message, which puts "https: /host" where the address was.
const OURS = [SUPABASE_URL, APP_URL].map((url) => new URL(url).host.replaceAll('.', '\\.')).join('|')
const REFUSED = new RegExp(`^Fetch API cannot load https?: ?//?(?:${OURS})/\\S* due to access control checks\\.$`)

/** Watches the page's navigations from now on. The answer says of a page error's text whether it is a request cut off by the test leaving. */
export function cutOffByLeaving(page: Page): (text: string) => boolean {
  let started = 0
  let leaving = false
  for (const how of ['goto', 'reload', 'goBack', 'goForward'] as const) {
    const real = (page[how] as (...args: unknown[]) => Promise<unknown>).bind(page)
    Object.assign(page, {
      [how]: async (...args: unknown[]) => {
        started++
        try {
          return await real(...args)
        } finally {
          if (--started === 0) leaving = false
        }
      },
    })
  }
  page.on('request', (r) => {
    if (started && r.isNavigationRequest() && r.frame() === page.mainFrame()) leaving = true
  })
  // The new document is there: the old one can say nothing more.
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) leaving = false
  })
  return (text) => leaving && REFUSED.test(text)
}
