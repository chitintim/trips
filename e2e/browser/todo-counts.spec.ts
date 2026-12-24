/**
 * One to-do count: the number on the Today tab and what Today shows (the first card, "Your to-dos" and the to-do rows under "Organising") come from
 * the same selector (useTodos) and must agree; so must "N to-dos are waiting" and the sheet's "After you reply". Your trips shows
 * "Needs you" (yes or no, from the database), not a number.
 */
import { test, expect } from '../support/test'
import { openScreen } from '../design/prepare'
import { SCREENS } from '../design/screens'

test.describe('the to-do count', () => {
  test.use({ locale: 'en-GB', timezoneId: 'Europe/London', contextOptions: { reducedMotion: 'reduce' }, serviceWorkers: 'block' })

  // 10/11: Today in planning, organiser and participant. 18/19: the same on the trip.
  for (const nn of [10, 11, 18, 19]) {
    const screen = SCREENS.find((s) => s.nn === nn)!
    test(`${screen.viewer}, ${screen.state}: tab, Today and sheet agree`, async ({ page, mock }) => {
      await openScreen(page, mock, screen)
      const tab = page.locator('nav, aside').getByRole('button', { name: /^Today/ }).filter({ visible: true }).first()
      // The count shows once it has loaded; every one of these people has something to do.
      await expect(tab).toHaveAttribute('aria-label', /, \d+ to-dos?/)
      const badge = Number((await tab.getAttribute('aria-label'))!.match(/, (\d+) to-dos?/)![1])

      const main = page.locator('#root main')
      // The "Your to-dos" heading and the organiser's to-do rows add up to the tab; with no heading, the first card holds them.
      const shown = async () => {
        const card = main.getByTestId('where-you-stand')
        const inCard = (await card.count()) ? Number(await card.getAttribute('data-todo-count')) : 0
        const heading = main.getByRole('heading', { name: /^Your to-dos/ })
        const yours = (await heading.count()) ? Number((await heading.first().textContent())!.match(/\d+/)?.[0] ?? 0) : 0
        const organising = main.getByRole('region', { name: 'Organising' })
        const jobs = (await organising.count()) ? await organising.getByRole('button', { name: /^(Decide|Book|Invite|Ask the group|Freeze|Close answers|Tie|A place is free)/ }).count() : 0
        // The heading holds every to-do of one's own, the card's included ("N to-dos are above"); a job the card stands for is the organiser's.
        const jobInCard = (await card.count()) && (await card.getAttribute('data-next')) === 'organiser' ? inCard : 0
        return (yours || inCard - jobInCard) + jobInCard + jobs
      }
      await expect.poll(shown, { message: 'what Today shows adds up to the tab' }).toBe(badge)
      await expect(main.getByText(/to-dos in all:/)).toHaveCount(0)

      // The sheet is the shared to-dos only (questions and payments live on their own screens), so "Yours" is part of the number, never more.
      await page.goto(`${screen.url}?open=todos-all`)
      const sheet = page.getByRole('dialog').last()
      await expect(sheet).toBeVisible()
      await page.waitForLoadState('networkidle')
      const headings = await sheet.getByRole('heading', { level: 3 }).allTextContents()
      expect(Number(headings.find((h) => h.startsWith('Yours'))?.match(/\d+\s*$/)?.[0] ?? 0), headings.join(' | ')).toBeLessThanOrEqual(badge)
    })
  }

  test('somebody who has not replied: the sheet holds as many as Today says are waiting, and the tab counts the rest', async ({ page, mock }) => {
    const screen = SCREENS.find((s) => s.nn === 49)!
    await openScreen(page, mock, screen)
    const sheet = page.getByRole('dialog').last()
    const headings = await sheet.getByRole('heading', { level: 3 }).allTextContents()
    const held = Number(headings.find((h) => h.startsWith('After you reply'))?.match(/\d+\s*$/)?.[0] ?? 0)
    expect(held, headings.join(' | ')).toBeGreaterThan(0)
    // A question that waits opens from its row.
    await sheet.getByRole('button', { name: /dinner|staying|pass|trip|guide|transfer/i }).first().click()
    await expect(page.getByRole('dialog', { name: /Your answers|\?/ })).toBeVisible()
    await page.goto(screen.url)
    await expect(sheet).toBeVisible()
    await sheet.getByRole('button', { name: 'Close' }).click()
    await expect(page.locator('#root main').getByRole('button', { name: new RegExp(`^${held} to-dos? (is|are) waiting`) })).toBeVisible()
    // What waits is not counted on the tab: a full trip asks for no reply and nothing is owed.
    await expect(page.locator('nav, aside').getByRole('button', { name: 'Today', exact: true }).filter({ visible: true }).first()).toBeVisible()
  })
})
