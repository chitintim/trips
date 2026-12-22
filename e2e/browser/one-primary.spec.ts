/**
 * At most one filled button on any screen or sheet: every screen and state the design capture visits (e2e/design/screens.ts),
 * judged by what is painted with --action. Chosen things (tabs, chips, segments, tick boxes) are not buttons of this kind.
 */
import { test, expect } from '../support/test'
import { openScreen } from '../design/prepare'
import { SCREENS } from '../design/screens'
import { measure } from '../design/measure'

test.describe('one filled button at most', () => {
  test.use({ locale: 'en-GB', timezoneId: 'Europe/London', contextOptions: { reducedMotion: 'reduce' }, serviceWorkers: 'block' })
  // eslint-disable-next-line no-empty-pattern -- only the test info is needed
  test.beforeEach(({}, info) => {
    test.skip(info.project.name !== 'chromium-phone', 'what is filled does not depend on the engine: one phone pass is enough')
  })

  for (const screen of SCREENS) {
    test(`${screen.nn} ${screen.screen} ${screen.state} (${screen.viewer})`, async ({ page, mock }) => {
      await openScreen(page, mock, screen)
      const { filledButtons } = await page.evaluate(measure)
      expect(filledButtons.length, filledButtons.join(' | ')).toBeLessThanOrEqual(1)
    })
  }
})
