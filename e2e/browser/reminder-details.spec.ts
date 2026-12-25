/**
 * "Send a reminder" says whether the sender's payment details are in the app, so it waits until they are known and never says there are none when
 * they could not be read (review 168 S1).
 */
import type { Page } from '@playwright/test'
import { test, expect } from '../support/test'
import { sessionFor, type MockBackend } from '../support/mock'
import { STORAGE_KEY } from '../support/env'
import { pinDate } from '../support/clock'
import { D, NOW, P, makeDesignDb } from '../support/fixtures/design/db'

const NONE = "Tell me how you'd like to pay"
const HAVE = 'My payment details are in the app.'

async function olivia(page: Page, mock: MockBackend) {
  mock.db = makeDesignDb()
  mock.currentUserId = P.olivia
  mock.clock = NOW
  await pinDate(page.context(), NOW)
  const session = sessionFor(mock.user(P.olivia))
  session.expires_at = Math.floor(Date.parse(NOW) / 1000) + 86_400
  await page.addInitScript(
    ([key, value]) => {
      window.localStorage.setItem(key, value)
      window.sessionStorage.setItem('trips-redirect-prompted', '1')
    },
    [STORAGE_KEY, JSON.stringify(session)]
  )
}

const sheet = (page: Page) => page.getByRole('dialog', { name: 'Settle up' })
const remind = (page: Page) => sheet(page).getByRole('button', { name: /Send a reminder/ }).first()
const open = async (page: Page) => {
  await page.goto(`/${D.japow}/money`)
  await page.locator('main').getByRole('button', { name: 'Settle up', exact: true }).click()
  await expect(remind(page)).toBeVisible()
}
const message = (page: Page) => page.getByLabel('Message')

test('before the details have arrived the button waits and says why; then the message is true', async ({ page, mock }) => {
  await olivia(page, mock)
  let release = () => {}
  const arrived = new Promise<void>((done) => (release = done))
  await page.context().route(/rpc\/get_payees/, async (route) => {
    await arrived
    await route.fallback()
  })
  await open(page)
  await expect(remind(page)).toHaveAttribute('aria-disabled', 'true')
  await expect(sheet(page).getByText('Loading your payment details.').first()).toBeVisible()
  await remind(page).click({ force: true })
  await expect(message(page)).toHaveCount(0)
  release()
  await expect(remind(page)).not.toHaveAttribute('aria-disabled', 'true')
  await remind(page).click()
  await expect(message(page)).toHaveValue(new RegExp(HAVE.replace('.', '\\.')))
})

test('when the read fails the button says so, offers another try, and nothing claims there are no details', async ({ page, mock }) => {
  await olivia(page, mock)
  let down = true
  await page.context().route(/rpc\/get_payees/, async (route) => {
    if (down) await route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"down"}' })
    else await route.fallback()
  })
  await open(page)
  await expect(sheet(page).getByText("Couldn't load your payment details.").first()).toBeVisible({ timeout: 20_000 })
  await expect(remind(page)).toHaveAttribute('aria-disabled', 'true')
  await remind(page).click({ force: true })
  await expect(message(page)).toHaveCount(0)
  down = false
  await sheet(page).getByRole('button', { name: 'Try again' }).first().click()
  await expect(remind(page)).not.toHaveAttribute('aria-disabled', 'true')
  await remind(page).click()
  await expect(message(page)).toHaveValue(new RegExp(HAVE.replace('.', '\\.')))
  await expect(message(page)).not.toHaveValue(new RegExp(NONE))
})

test('with no signal and no details read, no message is written', async ({ page, mock, context }) => {
  await olivia(page, mock)
  await page.context().route(/rpc\/get_payees/, () => {})
  await open(page)
  await context.setOffline(true)
  await expect(sheet(page).getByText('Needs signal').first()).toBeVisible()
  await remind(page).click({ force: true })
  await expect(message(page)).toHaveCount(0)
  await context.setOffline(false)
})
