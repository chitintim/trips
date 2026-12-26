import type { Page } from '@playwright/test'
import { STORAGE_KEY } from './env'
import { goToApp } from './settled'

/**
 * Puts the sign-in on the device from the sign-in page, once the worker is up.
 *
 * The wait matters. A page that is left within milliseconds of registering a worker for the first time now and then leaves this WebKit's
 * registration "installing" for good (5 in 400, with an empty worker and no app; 0 in 200 after waiting): `ready` never resolves, and neither
 * unregistering nor a new tab helps. No person leaves that fast; these tests did.
 */
export async function signInOnDevice(page: Page, session: object) {
  await goToApp(page, '/login')
  // Not `evaluate`: this one starts again in the new document, should the page be loaded again while it waits.
  await page.waitForFunction(() => navigator.serviceWorker.ready.then(() => true), undefined, { timeout: 30_000 })
  await page.evaluate(({ k, v }) => localStorage.setItem(k, v), { k: STORAGE_KEY, v: JSON.stringify(session) })
}
