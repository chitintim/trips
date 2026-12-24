/** Signing in as anybody on the design capture's trips (e2e/support/fixtures/design), at its fixed moment. */
import type { Page } from '@playwright/test'
import { test, expect } from '../support/test'
import { pinDate } from '../support/clock'
import { sessionFor, type MockBackend } from '../support/mock'
import { STORAGE_KEY } from '../support/env'
import { NOW, NOW_DURING, makeDesignDb } from '../support/fixtures/design/db'
import type { Db } from '../support/fixtures'

export { test, expect }

export async function sessionPage(page: Page, mock: MockBackend, userId: string, stage: 'before' | 'during' = 'before', change?: (db: Db) => void, at?: string, moves = false) {
  const p = await page.context().newPage()
  const size = page.viewportSize()
  if (size) await p.setViewportSize(size)
  mock.db = makeDesignDb(stage === 'during' ? { stage: 'during' } : {})
  change?.(mock.db)
  mock.currentUserId = userId
  const now = at ?? (stage === 'during' ? NOW_DURING : NOW)
  mock.clock = now
  if (moves) await p.clock.install({ time: new Date(now) })
  else await pinDate(p, now)
  const session = sessionFor(mock.user(userId))
  session.expires_at = Math.floor(Date.parse(now) / 1000) + 86_400
  await p.addInitScript(
    ({ key, value }) => {
      window.localStorage.setItem(key, value)
      window.sessionStorage.setItem('trips-redirect-prompted', '1')
    },
    { key: STORAGE_KEY, value: JSON.stringify(session) }
  )
  return p
}
