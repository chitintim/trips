/** The helper every offline test starts with (signedIn.ts, settled.ts), against the slowest order the pages can arrive in. */
import { expect } from '@playwright/test'
import { ID } from '../support/fixtures'
import { sessionFor } from '../support/mock'
import { Servers } from './servers'
import { signInOnDevice } from './signedIn'
import { STORAGE_KEY } from './env'
import { test } from './test'

/** public/404.html's job, done only after the page has counted as loaded. */
const LATE_404 = `<!doctype html><script>addEventListener('load', () => setTimeout(() => location.replace('/?/login'), 500))</script>`

test('signing in on the device waits for the app, not for the empty page that sends to it', async ({ page }) => {
  const servers = new Servers()
  servers.mock.currentUserId = ID.pat
  servers.page404 = LATE_404
  await servers.start()
  try {
    await signInOnDevice(page, sessionFor(servers.mock.user()))
    expect(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)).not.toBeNull()
  } finally {
    await servers.stop()
  }
})
