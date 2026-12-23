/** The ruler itself (measure.ts, check.mjs) and the wait before a picture (prepare.ts), on small pages whose faults are known. */
import { test, expect, signIn } from '../support/test'
import { SUPABASE_URL, ANON_KEY } from '../support/env'
import { measure } from './measure'
import { settled } from './prepare'
// @ts-expect-error -- a plain script with no types
import { exclusions, withoutExclusions } from './check.mjs'

const box = (style: string, label: string) => `<button style="position:absolute;margin:0;padding:0;border:0;${style}">${label}</button>`

/** One crowded pair, one pair only close because a pinned-looking box clips it, one scrolling pair at 5px, one broken word and one broken address. */
const PAGE = `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{margin:0;width:390px;height:844px;overflow:hidden;font:16px/20px monospace}button{height:44px}</style>
${box('left:0;top:0;width:100px', 'Crowd one')}
${box('left:104px;top:0;width:100px', 'Crowd two')}

<!-- a scrolling box whose lower row lies under the button below it: only its hidden part is near -->
<div style="position:absolute;left:0;top:100px;width:200px;height:100px;overflow:auto">
  <div style="position:relative;height:400px">${box('left:0;top:80px;width:100px', 'Clipped row')}</div>
</div>
${box('left:0;top:226px;width:100px', 'Under the box')}

<!-- a scrolling box with a row in full view, 5px above a button outside it -->
<div style="position:absolute;left:0;top:300px;width:200px;height:100px;overflow:auto">
  <div style="position:relative;height:400px">${box('left:0;top:56px;width:100px', 'Scrolling row')}</div>
</div>
${box('left:0;top:405px;width:100px', 'Still button')}

<p style="position:absolute;top:500px;width:70px;margin:0;overflow-wrap:anywhere">Featherstonehaugh</p>
<p style="position:absolute;top:600px;width:70px;margin:0;word-break:break-all">https://example.test/a-very-long-welcome-pack</p>
<p style="position:absolute;top:700px;width:70px;margin:0">Half-timbered</p>
`

test.describe('the ruler', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('crowded, clipped and scrolling pairs, broken words and addresses', async ({ page }) => {
    await page.setContent(PAGE)
    const data = await page.evaluate(measure)
    const pairs = (list: Array<{ a: string; b: string }>) => list.map((p) => `${p.a} / ${p.b}`).sort()

    // Without exclusions the clipped row counts too: its own box overlaps the button under the scrolling box.
    expect(pairs(data.original.crowdedPairs)).toEqual(['Clipped row / Under the box', 'Crowd one / Crowd two', 'Scrolling row / Still button'])
    expect(pairs(data.crowdedPairs)).toEqual(['Crowd one / Crowd two', 'Scrolling row / Still button'])
    expect(data.excluded.hiddenPairs).toBe(1)
    expect(data.crowdedPairs.find((p: { a: string }) => p.a === 'Scrolling row')!.gapPx).toBe(5)

    expect(data.brokenWords.map((w: { word: string }) => w.word)).toEqual(['Featherstonehaugh'])
    expect(data.loadingRows).toBe(0)

    expect(withoutExclusions([data])[0].crowdedPairs).toHaveLength(3)
    expect(exclusions([data])).toContain('pairs that cannot both be tapped, or are one compound control: 1 crowded pairs')
  })
})

test.describe('the wait before a picture', () => {
  test.beforeEach(async ({ page, mock }) => {
    await signIn(page, mock)
    await page.goto('/login')
    await page.waitForLoadState('networkidle')
  })

  test('gives up, naming the screen and the request, when one is never answered', async ({ page, mock }) => {
    mock.override({ match: (target) => target === 'rest/never', delay: 20_000 })
    await page.evaluate(([url, key]) => void fetch(`${url}/rest/v1/never`, { headers: { apikey: key } }), [SUPABASE_URL, ANON_KEY])
    await expect.poll(() => mock.openRequests).toBeGreaterThan(0)
    await expect(settled(page, mock, 'screen 40', 2000)).rejects.toThrow(/screen 40: still loading after 2s: .*unanswered GET .*\/rest\/v1\/never/)
  })

  test('gives up while a loading row is on the page', async ({ page, mock }) => {
    await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<div role="status" aria-label="Loading"></div>'))
    await expect(settled(page, mock, 'screen 85', 2000)).rejects.toThrow(/screen 85: still loading after 2s: loading/)
  })

  test('gives up while the page still says "Loading…"', async ({ page, mock }) => {
    await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<p>Loading…</p>'))
    await expect(settled(page, mock, 'screen 68', 2000)).rejects.toThrow(/screen 68: still loading after 2s: loading/)
  })

  test('passes once everything has arrived', async ({ page, mock }) => {
    await settled(page, mock, 'sign in', 10_000)
    expect(mock.openRequests).toBe(0)
  })
})
