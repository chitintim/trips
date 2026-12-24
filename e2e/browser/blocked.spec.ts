/**
 * What cannot work now is drawn one way (142, 2): flat and grey, unfaded, with an icon and the reason in words beside it. A tap does nothing but repeat
 * the reason. The screens that still need their own package's work carry its tag.
 */
import type { Page } from '@playwright/test'
import { test, expect } from '../support/test'
import { openScreen } from '../design/prepare'
import { SCREENS } from '../design/screens'

test.use({ viewport: { width: 390, height: 844 }, locale: 'en-GB', timezoneId: 'Europe/London', contextOptions: { reducedMotion: 'reduce' }, serviceWorkers: 'block' })
// eslint-disable-next-line no-empty-pattern -- only the test info is needed
test.beforeEach(({}, info) => {
  test.skip(info.project.name === 'chromium-desktop', 'these are phone screens')
})

/** Every blocked control on the top layer, as it is painted. */
const blockedControls = () => {
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
  const rgba = (colour: string) => {
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = colour
    ctx.fillRect(0, 0, 1, 1)
    return [...ctx.getImageData(0, 0, 1, 1).data]
  }
  const lum = ([r, g, b]: number[]) => {
    const [x, y, z] = [r, g, b].map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    return 0.2126 * x + 0.7152 * y + 0.0722 * z
  }
  const ratio = (a: number[], b: number[]) => {
    const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m)
    return (x + 0.05) / (y + 0.05)
  }
  const behind = (el: Element) => {
    for (let n = el.parentElement; n; n = n.parentElement) {
      const c = rgba(getComputedStyle(n).backgroundColor)
      if (c[3] > 0) return c
    }
    return rgba(getComputedStyle(document.body).backgroundColor)
  }
  const top = [...document.querySelectorAll('[data-modal-root]')].pop() ?? document.getElementById('root')!
  return [...top.querySelectorAll<HTMLElement>('[data-blocked], [data-write]')]
    .filter((el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible' && el.getAttribute('aria-disabled') === 'true')
    .map((el) => {
      const s = getComputedStyle(el)
      const under = behind(el)
      const bg = rgba(s.backgroundColor)
      const fill = bg[3] > 0 ? bg : under
      // A row's words are its spans'; a button's are its own.
      const words = [el, ...el.querySelectorAll('span')].filter((n) => [...n.childNodes].some((c) => c.nodeType === 3 && c.textContent!.trim()))
      let opacity = 1
      for (let n: Element | null = el; n; n = n.parentElement) opacity *= Number(getComputedStyle(n).opacity)
      const reason = (el.getAttribute('aria-describedby') ?? '')
        .split(' ')
        .map((id) => document.getElementById(id))
        .find((n) => n && n.textContent!.trim() && n.getBoundingClientRect().height > 2 && getComputedStyle(n).visibility === 'visible')
      return {
        name: (el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40),
        fill: Math.round(ratio(fill, under) * 100) / 100,
        words: Math.round(Math.min(...(words.length ? words : [el]).map((n) => ratio(rgba(getComputedStyle(n).color), fill))) * 100) / 100,
        opacity,
        icon: !!el.querySelector('svg') || !!reason?.querySelector('svg'),
        reason: reason?.textContent?.trim() ?? '',
      }
    })
}

async function check(page: Page) {
  const found = await page.evaluate(blockedControls)
  expect(found.length, 'something on this screen is blocked').toBeGreaterThan(0)
  for (const c of found) {
    expect(c.fill, `${c.name}: fill against what is behind it`).toBeLessThanOrEqual(1.5)
    expect(c.words, `${c.name}: words`).toBeGreaterThanOrEqual(4.5)
    expect(c.opacity, `${c.name}: opacity`).toBe(1)
    expect(c.icon, `${c.name}: an icon`).toBe(true)
    expect(c.reason, `${c.name}: a reason in view`).not.toBe('')
  }
  const requests: string[] = []
  page.on('request', (r) => {
    if (r.method() !== 'GET' && r.method() !== 'HEAD') requests.push(r.url())
  })
  const url = page.url()
  const root = (await page.getByRole('dialog').count()) > 0 ? page.getByRole('dialog').last() : page.locator('#root')
  const first = root.locator('[data-blocked][aria-disabled="true"], [data-write][aria-disabled="true"]').filter({ visible: true }).first()
  // `force`: Playwright will not tap what is aria-disabled by itself.
  await first.click({ force: true })
  expect(requests).toEqual([])
  expect(page.url()).toBe(url)
}

// 156 money offline, 163 sign-in ended, 213 record a payment, 243 itemised, 246 photo buttons, 325 email settings, 375 give a place / remove.
const SCREENS_WITH_BLOCKED: Array<[number, string]> = [
  [156, '@X1'],
  [163, '@X3'],
  [213, '@X1'],
  [243, '@X2'],
  [246, '@X2'],
  [325, '@X5'],
  [375, '@X4'],
]

for (const scheme of ['light', 'dark'] as const) {
  for (const [nn, tag] of SCREENS_WITH_BLOCKED) {
    test(`${nn} ${scheme}: what is blocked looks it and says why ${tag}`.trim(), async ({ page, mock }) => {
      await page.emulateMedia({ colorScheme: scheme })
      await openScreen(page, mock, SCREENS.find((s) => s.nn === nn)!)
      await check(page)
    })
  }
}
