/** Review 161, SHOULD-FIX 2 and 3: after a look-alike answer the focus is on screen and what was recorded is said. */
import { expect, ID, signIn, test } from '../support/test'

const payment = (i: number) => ({
  id: `00000000-0000-4000-9000-00000000f20${i}`, trip_id: ID.tripPlan, from_user_id: ID.pat, to_user_id: ID.olive, amount: 5, currency: 'GBP', status: 'marked_paid', notes: null, payment_method: 'Cash',
  recorded_adhoc: true, receipt_disputed_at: null, last_retracted_at: null, settled_at: new Date().toISOString(), created_at: new Date(Date.now() + i * 1000).toISOString(), created_by: ID.pat,
})

for (const [answer, words] of [['Only one arrived', 'Recorded: only one arrived'], ['Neither has arrived', 'Recorded: neither has arrived']] as const)
  test(`"${answer}" is said, and the focus stays on screen`, async ({ page, mock }) => {
    mock.db.expenses = mock.db.expenses.filter((e) => e.id !== ID.expReceipt)
    for (let i = 1; i <= 2; i++) mock.db.settlements.push(payment(i) as never)
    await page.setViewportSize({ width: 320, height: 568 })
    await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => document.documentElement.style.setProperty('font-size', '200%', 'important')))
    await signIn(page, mock, 'organiser')
    await page.goto(`/${ID.tripPlan}/money`)
    await page.getByTestId('look-alike-card').getByRole('button', { name: answer }).focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('.toast-stack')).toContainText(words)
    await expect
      .poll(() => page.evaluate(() => { const b = document.activeElement!.getBoundingClientRect(); return document.activeElement !== document.body && b.bottom > 0 && b.top < innerHeight }))
      .toBe(true)
  })
