/** The offline pass's own helpers (signedIn.ts, settled.ts, servers.ts), against the orders of events that have failed a run. */
import { request } from 'node:http'
import { expect } from '@playwright/test'
import { ID } from '../support/fixtures'
import { sessionFor } from '../support/mock'
import { Servers } from './servers'
import { signInOnDevice } from './signedIn'
import { API_PORT, STORAGE_KEY } from './env'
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

test('a request cut off half way, as by a page that closes, does not fail the run', async () => {
  const servers = new Servers()
  await servers.start()
  try {
    await new Promise<void>((cut) => {
      const half = request({ host: 'localhost', port: API_PORT, method: 'POST', path: '/rest/v1/rpc/anything', headers: { 'content-length': 100 } })
      half.on('error', () => {})
      half.on('close', () => cut())
      half.write('{"a":', () => setTimeout(() => half.destroy(), 100))
    })
    // Time for the server to notice: what it threw then would fail this test.
    await new Promise((done) => setTimeout(done, 500))
  } finally {
    await servers.stop()
  }
})
