/** Text at 200% on a 320px phone, the four tabs of a trip under way with real-looking data: nothing sticks out sideways. */
import { test, expect, ID } from '../support/test'
import { sessionFor } from '../support/mock'
import { STORAGE_KEY } from '../support/env'
import { D, NOW, P, makeDesignDb } from '../support/fixtures/design/db'

for (const who of ['olivia', 'priya'] as const) {
  for (const when of ['before', 'during'] as const) {
    test(`320px at twice the text size, ${who}, ${when} the trip: no tab scrolls sideways`, async ({ page, mock, isMobile }) => {
      test.skip(!isMobile, 'phone widths')
      test.setTimeout(60_000)
      mock.db = makeDesignDb()
      const on = (days: number) => new Date(Date.parse(NOW) + days * 86_400_000).toISOString().slice(0, 10)
      if (when === 'during') Object.assign(mock.db.trips.find((t) => t.id === D.japow)!, { status: 'trip_ongoing', start_date: on(-2), end_date: on(5) })
      mock.currentUserId = P[who]
      mock.clock = NOW
      await page.clock.setFixedTime(new Date(NOW))
      const session = sessionFor(mock.user(P[who]))
      session.expires_at = Math.floor(Date.parse(NOW) / 1000) + 86_400
      await page.addInitScript(
        ([key, value]) => {
          window.localStorage.setItem(key, value)
          window.sessionStorage.setItem('trips-redirect-prompted', '1')
        },
        [STORAGE_KEY, JSON.stringify(session)]
      )
      await page.setViewportSize({ width: 320, height: 800 })
      for (const path of ['', '/plan', '/money', '/people']) {
        await page.goto(`/${D.japow}${path}`)
        await page.addStyleTag({ content: 'html{font-size:200% !important}' })
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
        await page.waitForLoadState('networkidle')
        const over = await page.evaluate(() => {
          const wide = document.documentElement.clientWidth
          const by = document.documentElement.scrollWidth - wide
          if (by <= 0) return []
          return [...document.querySelectorAll('main *')].filter((e) => e.getBoundingClientRect().right > wide + 1).slice(0, 5).map((e) => `${e.tagName} ${e.textContent?.slice(0, 40)}`).concat(`by ${by}px`)
        })
        expect(over, `${path || '/today'}`).toEqual([])
      }
    })
  }
}
