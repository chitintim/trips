/** What the capture promises about its pictures (pictures.ts, prepare.ts), on the screens that broke it and on small pages with known faults. */
import { test, expect } from '../support/test'
import { openScreen } from './prepare'
import { SCREENS } from './screens'
import { emptyPictures, hidePinned, LIVE_HOST, scrollSheet, sheetBehind, showLiveHost } from './pictures'
import { picturesProve } from './prove'

const screen = (nn: number) => SCREENS.find((s) => s.nn === nn)!

test.use({ viewport: { width: 390, height: 844 }, locale: 'en-GB', timezoneId: 'Europe/London', contextOptions: { reducedMotion: 'reduce' }, serviceWorkers: 'block' })
// eslint-disable-next-line no-empty-pattern -- only the test info is needed
test.beforeEach(({}, info) => {
  test.skip(info.project.name === 'chromium-desktop', 'these are phone screens; the pictures of them are taken in WebKit')
})

test('an invisible tile, a broken image and a pulsing block are each refused', async ({ page }) => {
  await page.setContent(`<!doctype html>
    <div class="leaflet-tile" style="width:256px;height:256px;opacity:0"></div>
    <img alt="Receipt" src="data:application/pdf;base64,JVBERi0xLjQK" style="width:100px;height:100px">
    <div class="animate-pulse" style="width:100px;height:20px"></div>
    <img alt="other layout" src="data:," style="display:none">`)
  await expect.poll(() => page.evaluate(emptyPictures)).toEqual(['map tile: opacity 0', 'image "Receipt": nothing loaded', 'still pulsing'])
})

for (const nn of [24, 32]) {
  test(`${nn}: the map tiles in view are drawn`, async ({ page, mock }) => {
    await openScreen(page, mock, screen(nn))
    const tiles = page.locator('.leaflet-tile')
    expect(await tiles.count()).toBeGreaterThan(0)
    expect(await tiles.evaluateAll((all) => [...new Set(all.map((t) => getComputedStyle(t).opacity))])).toEqual(['1'])
    expect(await page.evaluate(emptyPictures)).toEqual([])
  })
}

test('13 asks on a trip with a free place, and says how many are taken', async ({ page, mock }) => {
  await openScreen(page, mock, screen(13))
  await expect(page.getByTestId('are-you-coming-card')).toContainText(/9 of 12 places taken|3 places left/)
})

test('44: the picture shows the live address', async ({ page, mock }) => {
  await openScreen(page, mock, screen(44))
  await page.evaluate(showLiveHost, LIVE_HOST)
  const shown = await page.evaluate(() => [document.body.innerText, ...[...document.querySelectorAll('input')].map((i) => i.value)].join(' '))
  expect(shown).toContain(`${LIVE_HOST}/join/`)
  expect(shown).not.toContain('localhost')
})

// Sheets opened from another sheet. The one underneath must not look out above the one on top.
for (const nn of [26, 72, 116, 117, 127]) {
  test(`${nn}: no second sheet shows behind the first`, async ({ page, mock }) => {
    await openScreen(page, mock, screen(nn))
    expect(await page.evaluate(sheetBehind)).toBe(0)
  })
}

test('126: no blank receipt', async ({ page, mock }) => {
  await openScreen(page, mock, screen(126))
  // The gallery is at the end of the sheet.
  await page.evaluate(scrollSheet, true)
  // Every tile has something drawn in it: a picture that loaded, or (for a PDF) the receipt icon.
  const tiles = page.locator('[role="dialog"] ul.grid > li:has(button)')
  await expect(tiles.last()).toBeInViewport()
  await expect
    .poll(() =>
      tiles.evaluateAll((list) =>
        list.filter((li) => {
          const drawn = li.querySelector('img, svg')
          const box = drawn?.getBoundingClientRect()
          return !box || box.width < 8 || box.height < 8 || (drawn instanceof HTMLImageElement && drawn.naturalWidth === 0)
        }).length
      )
    )
    .toBe(0)
  await expect.poll(() => page.evaluate(emptyPictures)).toEqual([])
})

// The rules of the pictures, each broken on a small page to show that it is noticed.
const LONG = `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><body style="margin:0;font:16px sans-serif">
  <h1>At the top</h1><div style="height:1500px"></div><p id="low">Far down the page</p><div style="height:1500px"></div>
  <p id="hidden" style="position:fixed;left:8px;bottom:8px;margin:0">Under the bar</p>
  <div id="bar" style="position:fixed;left:0;right:0;bottom:0;height:60px;background:#000"></div>`
const made = (shows: Array<string | RegExp>) => ({ nn: 0, screen: 'made', state: 'up', viewer: 'participant' as const, url: '/', shows })

test('words at the top need no second picture; words further down get an --at- picture that holds them', async ({ page }) => {
  await page.setContent(LONG)
  let shots = 0
  await picturesProve(page, made(['At the top']), 'x', async () => void shots++)
  expect(shots).toBe(0)
  await picturesProve(page, made(['At the top', 'Far down the page']), 'x', async () => void shots++)
  expect(shots).toBe(1)
})

test('words that no picture can hold fail the capture: not there at all, or drawn under the bar', async ({ page }) => {
  await page.setContent(LONG)
  await expect(picturesProve(page, made(['Nowhere at all']), 'x', async () => undefined)).rejects.toThrow('in neither picture: "Nowhere at all"')
  await expect(picturesProve(page, made(['Under the bar']), 'x', async () => undefined)).rejects.toThrow('in neither picture')
})

test('a picture of the whole page has no bar across it, and the bar comes back', async ({ page }) => {
  await page.setContent(LONG)
  const bar = page.locator('#bar')
  await page.evaluate(hidePinned, true)
  await expect(bar).toBeHidden()
  await expect(page.locator('#hidden')).toBeHidden()
  await page.evaluate(hidePinned, false)
  await expect(bar).toBeVisible()
})
