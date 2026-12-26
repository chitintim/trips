/**
 * Waiting for the document that is going to stay, before anything is read from it or written to it.
 *
 * `goto` and `reload` can return too early here. Like the real host, the server answers a deep link ('/login', '/<trip>') with 404.html, whose
 * only job is to load the app at another address; now and then that empty page is the one the browser calls loaded. An `evaluate` sent to it
 * is cut off ("Execution context was destroyed") when the app's page arrives. Signing out ends the same way, with a load of the sign-in page.
 * A locator expectation looks again by itself; `evaluate`, and `expect.poll` around one, do not.
 *
 * Only the app's page has something in #root, and waitForSelector and waitForFunction carry on across a navigation.
 */
import type { Page } from '@playwright/test'

/** Longer than a single action: a server that does not answer keeps a page back for seconds (public/sw.js). */
const ARRIVE_MS = 30_000

export async function appDrawn(page: Page) {
  await page.waitForSelector('#root > *', { state: 'attached', timeout: ARRIVE_MS })
}

export async function goToApp(page: Page, path: string) {
  await page.goto(path)
  await appDrawn(page)
}

export async function reloadApp(page: Page) {
  await page.reload()
  await appDrawn(page)
}

/**
 * Presses "Sign out" in the confirmation and waits for the sign-in page the app then loads afresh (lib/signOut). The address reads /login, and
 * the form is drawn, on the page about to be thrown away, so neither says that the new one is there: a mark left on the old page does.
 */
export async function confirmSignOut(page: Page) {
  await page.evaluate(() => void ((window as { __beforeSignOut?: boolean }).__beforeSignOut = true))
  await page.getByRole('dialog', { name: 'Sign out?' }).getByRole('button', { name: 'Sign out' }).click()
  await page.waitForFunction(
    () => !(window as { __beforeSignOut?: boolean }).__beforeSignOut && location.pathname === '/login' && !!document.querySelector('#root > *'),
    undefined,
    { timeout: ARRIVE_MS },
  )
}
