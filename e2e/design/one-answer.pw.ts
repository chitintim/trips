/**
 * One debt, one answer: the amount and the person as read on Today (on the trip and after it), Money, "How this adds up", Settle up, the statement and
 * the reminder text, for both people of each state in e2e/support/journeysCases.ts.
 *
 * Each place is turned into the same short answer ("owes £100.00 to Olivia", "owed £60.00"); they must all agree. A contradiction is a fault of the app.
 * Run: see playwright.journeys.config.ts. The table goes to JOURNEYS_OUT/one-answer.md.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { test, expect } from '../support/test'
import type { MockBackend } from '../support/mock'
import { quiet, start } from '../support/journeys'
import { CASES, japow, type Case } from '../support/journeysCases'
import { OUT, type Reading } from '../support/journeysTable'
import { D } from '../support/fixtures/design/db'

const J = `/${D.japow}`
type Who = 'priya' | 'olivia'
const NAME: Record<Who, string> = { priya: 'Priya', olivia: 'Olivia' }
const other = (who: Who): Who => (who === 'priya' ? 'olivia' : 'priya')

interface Answer {
  /** `held`: owes only because of money not yet confirmed; the amount is what somebody says they sent. */
  says: 'owes' | 'owed' | 'square' | 'held'
  amount: string
  person?: string
}
const say = (a: Answer) => (a.says === 'square' ? 'all square' : `${a.says} ${a.amount}${a.person ? ` ${a.says === 'owes' ? 'to' : 'by'} ${a.person}` : ''}`)

const MONEY = String.raw`£([\d,]+(?:\.\d\d)?)`
const pounds = (text: string) => `£${text.includes('.') ? text : `${text}.00`}`
/** The headline words of the app, wherever they are written. The first that matches is the answer of that text. */
const HEADLINES: Array<[RegExp, Answer['says']]> = [
  [new RegExp(`\\w+ says they sent you ${MONEY}`), 'held'],
  [new RegExp(`You've sent ${MONEY} more than you owe`), 'owed'],
  [new RegExp(`You've sent ${MONEY} too much`), 'owed'],
  [new RegExp(`[Yy]ou(?:'re| are) owed ${MONEY}`), 'owed'],
  [new RegExp(`(?:You owe|you owe|Still to pay) ${MONEY}`), 'owes'],
]
function headline(text: string, place: string): Answer {
  // Between the label and its figure a place may say something else, in the order the page is written: what waits, what of it was sent, a look-alike
  // pair, since when it is frozen. Those are not the figure.
  const flat = text
    .replace(/’/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/Two payments of £[\d,.]+ (?:(?:from|to) [^£]*?|look the same, )so only one is counted until that's sorted out\. ?/g, '')
    .replace(new RegExp(`${MONEY} (?:more is waiting for you to confirm\\.|of this is money you sent [^£]*?to confirm) ?`, 'g'), '')
    .replace(/(?:· )?Some payments look recorded twice — check Settle up ?/g, '')
    .replace(/Balances frozen since \w{3} \d{1,2} \w{3} ?/g, '')
  const said = flat.replace(/(?:That's the|You were all square and|You didn't owe|You were owed £|You owed £)[^]*?(?:(?:they )?sent you|you sent \w+(?: \w+)?)[^.]*\. ?/g, '')
  const first = HEADLINES.map(([pattern, says]) => ({ found: pattern.exec(said), says })).filter((x) => x.found).sort((a, b) => a.found!.index - b.found!.index)[0]
  if (first) return { says: first.says, amount: pounds(first.found![1]) }
  if (/All square/i.test(flat)) return { says: 'square', amount: '£0.00' }
  throw new Error(`${place}: no amount read in: ${flat.slice(0, 500)}`)
}

const lines = async (target: Locator) => (await target.innerText()).replace(/’/g, "'").replace(/\s+/g, ' ')
const sheet = (page: Page) => page.getByRole('dialog').last()

async function go(page: Page, mock: MockBackend, url: string) {
  await page.goto(url)
  await page.locator('#root > *').first().waitFor()
  await quiet(page, mock)
}
async function openSettleUp(page: Page, mock: MockBackend) {
  await go(page, mock, `${J}/money`)
  await page.getByRole('button', { name: /^(Open Settle up|Settle up$)/ }).click()
  await expect(page.getByRole('dialog', { name: 'Settle up' })).toBeVisible()
  await quiet(page, mock)
}

/** Everything one person reads of their own money. */
async function read(page: Page, mock: MockBackend, c: Case, who: Who): Promise<Record<string, Reading>> {
  const out: Record<string, Reading> = {}
  const put = (place: string, a: Answer, text: string) => void (out[place] = { answer: say(a), ...a, text: text.slice(0, 400) })

  await start(page, mock, { who, tweak: (m) => japow(m, c, 'during') })
  await go(page, mock, J)
  const today = await lines(page.getByRole('region', { name: 'Money', exact: true }))
  put('today', { ...headline(today, 'Today'), person: /You owe £[\d,.]+ to (\w+)/.exec(today)?.[1] }, today)

  await go(page, mock, `${J}/money`)
  const money = await lines(page.locator('main'))
  // Above the list: the cards of payments to confirm come first and name other sums, so from the headline on.
  const head = /(\w+ says they sent you|You owe|You're owed|You've sent|All square).*?(?= Settle up| Open Settle up| How this adds up)/.exec(money)
  expect(head, money.slice(0, 600)).not.toBeNull()
  put('money', headline(head![0], 'Money'), head![0])

  await page.getByRole('button', { name: 'How this adds up' }).click()
  await quiet(page, mock)
  const sum = await lines(sheet(page))
  const result = await lines(sheet(page).locator('p.text-title'))
  const toPay = /To settle up (?:.*?)(?:You pay (\w+) |(\w+) pays you )£([\d,.]+\d)/.exec(sum)
  put('sum', { ...headline(result, 'How this adds up'), person: toPay?.[1] ?? toPay?.[2] }, `${result} // ${toPay?.[0] ?? ''}`)
  if (toPay) out.sum.pair = pounds(toPay[3])

  await openSettleUp(page, mock)
  const settle = await lines(sheet(page))
  const mine = headline(settle.slice(0, 260), 'Settle up')
  // The suggested row between these two people, if there is one.
  const name = NAME[other(who)]
  const row = new RegExp(`pay ${name}[^£]{0,30}£([\\d,.]+)|${name}[^£]{0,30} pays you £([\\d,.]+)`).exec(settle)
  put('settle', { ...mine, person: row ? name : undefined }, `${settle.slice(0, 150)} // ${row?.[0] ?? 'no row'}`)
  if (row) out.settle.pair = pounds(row[1] ?? row[2])

  await sheet(page).getByRole('button', { name: 'My statement' }).click()
  await quiet(page, mock)
  const statement = await lines(page.getByTestId('statement-net'))
  put('statement', headline(statement, 'Statement'), statement)

  await start(page, mock, { who, tweak: (m) => japow(m, c, 'after') })
  await go(page, mock, J)
  const after = await lines(page.getByTestId('settle-status-card'))
  put('todayAfter', { ...headline(after, 'Today after the trip'), person: /You owe £[\d,.]+ to (\w+)/.exec(after)?.[1] }, after)
  return out
}

/** The reminder the other person would send, read in their session: "Hi <name>, ... send me £x". */
async function reminder(page: Page, mock: MockBackend, c: Case, about: Who): Promise<Reading> {
  await start(page, mock, { who: other(about), tweak: (m) => japow(m, c, 'during') })
  await openSettleUp(page, mock)
  const buttons = sheet(page).getByRole('button', { name: /^Send a reminder/ })
  const settle = await lines(sheet(page))
  if (!(await buttons.count())) {
    // While part of this debt waits to be confirmed, the one being paid is asked to check it first and offered no reminder (141 P36).
    if (c.id === 'waiting' && about === 'priya') {
      expect(settle).toContain("Check Priya's £40.00 first.")
      return { answer: 'none offered (check first)', says: 'square', amount: '', text: '' }
    }
    // With a pair that looks recorded twice, Settle up offers nothing for either person until it is sorted out, and says so.
    if (/Is this one payment or two\?|look the same/.test(settle)) return { answer: 'none offered (look-alike)', says: 'square', amount: '', text: '' }
    expect(settle, 'no reminder button, so nothing should be owed to the sender by this person').not.toMatch(new RegExp(`${NAME[about]}[^£]{0,30} pays you`))
    return { answer: 'none (nothing to ask)', says: 'square', amount: '', text: '' }
  }
  // Rows owed to the sender, in the order of the list: the one for this person.
  const payers = [...settle.matchAll(/(\w+)(?: [^\s£]+){0,3}? pays you £/g)].map((m) => m[1])
  await buttons.nth(Math.max(0, payers.indexOf(NAME[about]))).click()
  const text = await sheet(page).getByRole('textbox', { name: 'Message' }).inputValue()
  const found = /^Hi (\w+), when you get a moment, could you send me (?:the other )?£([\d,.]+) /.exec(text)
  expect(found, text).not.toBeNull()
  expect(found![1]).toBe(NAME[about])
  const a: Answer = { says: 'owes', amount: pounds(found![2]), person: NAME[other(about)] }
  return { answer: say(a), ...a, text }
}

const PLACES = ['today', 'todayAfter', 'money', 'sum', 'settle', 'statement'] as const

CASES.forEach((c, i) => {
  for (const who of ['priya', 'olivia'] as const) {
    test(`${c.id}, ${who}: one answer (${c.what})`, async ({ page, mock, browser }, info) => {
      test.slow()
      const readings = await read(page, mock, c, who)
      // The other person's session needs a browser of its own: the first one is signed in already.
      const second = await browser.newContext({ baseURL: info.project.use.baseURL, viewport: { width: 390, height: 844 }, locale: 'en-GB', timezoneId: 'Europe/London', serviceWorkers: 'block' })
      try {
        const theirs = new (mock.constructor as new () => MockBackend)()
        await theirs.install(second)
        readings.reminder = await reminder(await second.newPage(), theirs, c, who)
        expect(theirs.leaks).toEqual([])
      } finally {
        await second.close()
      }

      const faults: string[] = []
      const main = readings.money
      for (const place of PLACES) {
        const r = readings[place]
        if (r.says !== main.says || r.amount !== main.amount) faults.push(`${place} says "${r.answer}", Money says "${main.answer}"`)
        // With one counterparty on the design trip's debtor, and two people elsewhere, a person named is that one.
        if (r.person && r.person !== NAME[other(who)]) faults.push(`${place} names ${r.person}`)
      }
      // The row between the two, the sum's sentence and the reminder. (Olivia on the design trip is owed by many: her total is not the pair's figure.)
      const pair = readings.settle.pair
      if (readings.reminder.amount && readings.reminder.says === 'owes') {
        const debtorRow = main.says === 'owes' || (c.id === 'design-trip' && who === 'olivia')
        if (debtorRow && main.says === 'owes' && readings.reminder.amount !== main.amount) faults.push(`the reminder asks ${readings.reminder.amount}, Money says "${main.answer}"`)
        if (pair && readings.reminder.amount !== pair) faults.push(`the reminder asks ${readings.reminder.amount}, the Settle up row says ${pair}`)
      }
      // Money owed only because of a payment not yet confirmed is said in words and offered in no row (review 143, item 2).
      if (c.id === 'too-much') {
        if (pair) faults.push(`the Settle up row offers ${pair} before the payment is confirmed`)
      } else if (c.id !== 'design-trip' || who === 'priya') {
        if (main.says !== 'square' && pair !== main.amount) faults.push(`the Settle up row says ${pair ?? 'nothing'}, the headline ${main.amount}`)
        if (readings.sum.pair && readings.sum.pair !== main.amount) faults.push(`the sum says to pay ${readings.sum.pair}, the headline ${main.amount}`)
      }

      mkdirSync(join(OUT, 'one-answer'), { recursive: true })
      writeFileSync(join(OUT, 'one-answer', `${i}-${who === 'priya' ? 1 : 2}.json`), JSON.stringify({ case: c.id, what: c.what, who, readings, faults }, null, 1))
      expect(faults).toEqual([])
    })
  }
})
