/**
 * The gate (review 142, 3.5): every screen in screens.ts at 390 and 320, measured by the capture's ruler. No baseline file and no allowance: a new screen in
 * the list is held to it the day it is added. The map's two zoom buttons are the library's (measure.ts leaves them out).
 */
import { test, expect } from '../support/test'
import { openScreen } from './prepare'
import { measure } from './measure'
import { SCREENS } from './screens'
import { screenNumbers } from './screenList'

const only = screenNumbers(process.env.GATE_SCREENS ?? '', SCREENS.map((s) => s.nn))

for (const width of [390, 320]) {
  for (const screen of SCREENS.filter((s) => !only.length || only.includes(s.nn))) {
    test(`${String(screen.nn).padStart(2, '0')}-${screen.screen}-${screen.state} ${screen.viewer} at ${width}`, async ({ page, mock }) => {
      await page.setViewportSize({ width, height: 844 })
      await openScreen(page, mock, screen)
      const data = await page.evaluate(measure)
      expect
        .soft({
          crowdedPairs: data.crowdedPairs,
          barCrowding: data.barCrowding,
          strandedSeparators: data.strandedSeparators,
          longSmallText: data.longSmallText,
          under44px: data.under44px,
        })
        .toEqual({ crowdedPairs: [], barCrowding: [], strandedSeparators: [], longSmallText: [], under44px: 0 })
    })
  }
}
