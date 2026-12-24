/**
 * Shared by the journeys (e2e/design/journeys.pw.ts) and the one-answer check (one-answer.pw.ts): signing in on the design fixtures, and a driver that
 * counts what a person does.
 */
import type { Locator, Page } from '@playwright/test'
import { sessionFor, type MockBackend } from './mock'
import { STORAGE_KEY } from './env'
import { pinDate } from './clock'
import { D, NOW, NOW_DURING, P, dashboardFor, makeDesignDb } from './fixtures/design/db'

export type Person = keyof typeof P

export interface Start {
  /** Nobody: signed out. */
  who: Person | null
  during?: boolean
  now?: string
  /** Changes the fixtures before the page opens. */
  tweak?: (mock: MockBackend) => void
}

/** A fresh design database, a pinned date and (unless signed out) a session. Call before the first `goto`. */
export async function start(page: Page, mock: MockBackend, { who, during, now, tweak }: Start) {
  mock.db = makeDesignDb(during ? { stage: 'during' } : {})
  const moment = now ?? (during ? NOW_DURING : NOW)
  mock.clock = moment
  mock.currentUserId = who ? P[who] : P.priya
  mock.override({ match: (t) => t === 'rpc/get_invitation_preview', body: [{ trip_name: 'Japow 2027', location: 'Hakuba, Nagano, Japan', start_date: '2027-01-24', end_date: '2027-01-31', accent_seed: D.japow, estimated_cost: 620, cost_currency: 'GBP', confirmed_count: 8, organizer_first_name: 'Olivia' }] })
  tweak?.(mock)
  if (who) mock.override({ match: (t) => t === 'rpc/my_dashboard', body: dashboardFor(mock.db, P[who]) })
  await pinDate(page.context(), moment)
  if (!who) return
  const session = sessionFor(mock.user(P[who]))
  session.expires_at = Math.floor(Date.parse(moment) / 1000) + 86_400
  await page.addInitScript(
    ([key, value]) => {
      if (window.sessionStorage.getItem('e2e-seeded')) return
      window.sessionStorage.setItem('e2e-seeded', '1')
      window.localStorage.setItem(key, value)
      window.sessionStorage.setItem('trips-redirect-prompted', '1')
    },
    [STORAGE_KEY, JSON.stringify(session)]
  )
}

/** Waits until the mock has answered everything and the page has stopped changing. */
export async function quiet(page: Page, mock: MockBackend) {
  let last = ''
  let same = 0
  const started = Date.now()
  for (;;) {
    const shape = await page
      .evaluate(() => `${document.querySelectorAll('*').length}:${document.body.innerText.length}:${document.querySelectorAll('[role="status"][aria-label="Loading"]').length}`)
      .catch(() => 'navigating')
    same = shape === last ? same + 1 : 0
    last = shape
    if (same >= 3 && !mock.pending().length && Date.now() - mock.lastRequestAt >= 300 && shape.endsWith(':0')) return
    if (Date.now() - started > 20_000) throw new Error(`the page did not settle: ${mock.pending().join(', ') || shape}`)
    await page.waitForTimeout(100)
  }
}

export interface Counts {
  taps: number
  screens: number
  fields: number
  /** Taps whose target was below the fold, so the person scrolled first. */
  scrolls: number
  path: string[]
}

/**
 * Does things as a person would and counts them. A tap is a tap; typing is a field, plus a tap if the field did not have the focus already. A screen is
 * an address or a sheet the person had not just been looking at. A control that is not there fails the script: nothing here is optional.
 */
export class Walker {
  readonly counts: Counts = { taps: 0, screens: 0, fields: 0, scrolls: 0, path: [] }
  private last = ''
  constructor(
    readonly page: Page,
    readonly mock: MockBackend
  ) {}

  private async where() {
    return this.page.evaluate(() => {
      const sheets = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].filter((el) => el.getClientRects().length > 0)
      const top = sheets.at(-1)
      const name = top ? (top.getAttribute('aria-label') ?? document.getElementById(top.getAttribute('aria-labelledby') ?? '')?.textContent ?? top.querySelector('h1,h2,h3')?.textContent ?? 'sheet') : ''
      return `${location.pathname}${name ? ` [${name.trim()}]` : ''}`
    })
  }

  private async look() {
    await quiet(this.page, this.mock)
    const now = await this.where()
    if (now === this.last) return
    this.last = now
    this.counts.screens++
  }

  /** Where the job starts: opening the app is not a tap. */
  async open(url: string) {
    await this.page.goto(url)
    await this.page.locator('#root > *').first().waitFor()
    await this.look()
  }

  private async one(target: Locator, what: string) {
    const seen = target.filter({ visible: true }).first()
    try {
      await seen.waitFor({ state: 'visible', timeout: 8_000 })
    } catch {
      const text = await this.page.locator('body').innerText()
      throw new Error(`no "${what}" on ${await this.where()} after: ${this.counts.path.join(' > ')}\n${text.slice(0, 2500)}`)
    }
    return seen
  }

  private async scrolled(target: Locator) {
    const box = await target.boundingBox()
    const height = this.page.viewportSize()!.height
    if (box && (box.y + box.height > height - 56 || box.y < 0)) {
      const inBar = await target.evaluate((el) => {
        for (let node: Element | null = el; node; node = node.parentElement) if (['fixed', 'sticky'].includes(getComputedStyle(node).position)) return true
        return false
      })
      if (!inBar) this.counts.scrolls++
    }
  }

  async tap(what: string, target: Locator) {
    const found = await this.one(target, what)
    await this.scrolled(found)
    await found.click()
    this.counts.taps++
    this.counts.path.push(what)
    await this.look()
  }

  async type(what: string, target: Locator, text: string) {
    const found = await this.one(target, what)
    const focused = await found.evaluate((el) => el === document.activeElement)
    if (!focused) {
      await this.scrolled(found)
      this.counts.taps++
    }
    await found.fill(text)
    this.counts.fields++
    this.counts.path.push(`type ${what}`)
    await this.look()
  }

  /** A native picker: one tap opens it, the pick is a field. */
  async choose(what: string, target: Locator, label: string) {
    const found = await this.one(target, what)
    await this.scrolled(found)
    await found.selectOption({ label })
    this.counts.taps++
    this.counts.fields++
    this.counts.path.push(`choose ${what}`)
    await this.look()
  }

  /** Something the job needs to end up reading: it must be on the page. */
  async read(what: string, target: Locator) {
    const found = await this.one(target, what)
    await this.scrolled(found)
    this.counts.path.push(`read ${what}`)
    return found
  }
}

/**
 * `create_trip_v2` for the fixtures: the trip and its organiser appear, with what the wizard sent. The id is the one the wizard made, as the database
 * answers it: the wizard's second save (replies, places) goes to that id.
 */
export function answerCreateTrip(mock: MockBackend, organiser: Person) {
  const answer = {
    body: '' as string,
    match: (target: string, _method: string, body: unknown) => {
      if (target !== 'rpc/create_trip_v2') return false
      const { p_trip: sent, p_client_id: id } = body as { p_trip: Record<string, unknown>; p_client_id: string }
      answer.body = id
      if (!mock.db.trips.some((t) => t.id === id)) {
        const model = mock.db.trips.find((t) => t.id === D.sail)!
        mock.db.trips.push({ ...model, confirmation_enabled: false, confirmation_deadline: null, capacity_limit: null, ...sent, id, created_by: P[organiser], status: 'gathering_interest', created_at: NOW, updated_at: NOW })
        const me = mock.db.trip_participants.find((p) => p.trip_id === D.sail && p.user_id === P.olivia)!
        mock.db.trip_participants.push({ ...me, trip_id: id, user_id: P[organiser], role: 'organizer', confirmation_status: 'confirmed', confirmed_at: NOW })
      }
      return true
    },
  }
  mock.override(answer)
}

/** The sign-up function and the join, for an invite link opened by somebody with no account: they become `newcomer`, on Japow, not yet answered. */
export function answerJoin(mock: MockBackend, newcomer: Person) {
  const invitation = { invitation_id: 'invitation-link', trip_id: D.japow }
  mock.currentUserId = P[newcomer]
  mock.override({ match: (t, _m, body) => t === 'functions/invite-signup' && (body as { action?: string })?.action === 'check', body: { status: 'valid', ...invitation } })
  mock.override({ match: (t, _m, body) => t === 'functions/invite-signup' && (body as { action?: string })?.action === 'signup', body: { status: 'verify', email_sent: true, ...invitation } })
  mock.override({
    match: (t) => {
      if (t !== 'rpc/join_trip_via_link') return false
      if (!mock.db.trip_participants.some((p) => p.trip_id === D.japow && p.user_id === P[newcomer])) {
        const model = mock.db.trip_participants.find((p) => p.trip_id === D.japow && p.user_id === P.nora)!
        mock.db.trip_participants.push({ ...model, user_id: P[newcomer] })
      }
      return true
    },
    body: { trip_id: D.japow },
  })
}
