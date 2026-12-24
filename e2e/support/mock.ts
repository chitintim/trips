/* eslint-disable @typescript-eslint/no-explicit-any -- loosely typed test data */
/**
 * A small in-memory stand-in for the parts of Supabase the app talks to: PostgREST tables (filters, order, paging,
 * the embeds the app asks for), database functions, auth, storage and the edge functions. Nothing here reaches a network.
 * Every write is recorded in `writes`; anything asked for that has no answer is recorded in `unhandled`.
 */
import { deflateSync } from 'node:zlib'
import type { BrowserContext, Request, Route } from '@playwright/test'
import { SUPABASE_URL } from './env'
import { ID, makeDb, type Db, type Row } from './fixtures'

export interface Write {
  method: string
  /** e.g. `rpc/save_expense`, `rest/trip_actions`, `functions/receipt-claim` */
  target: string
  body: any
}

export interface Override {
  match: (target: string, method: string, body: any) => boolean
  status?: number
  body?: unknown
  /** Answer only this many times (default: always). */
  times?: number
  /** Hold the answer this long (ms). With no `status`/`body` the normal answer follows. */
  delay?: number
  /** Drop the connection instead of answering. */
  abort?: boolean
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET,POST,PATCH,PUT,DELETE,HEAD,OPTIONS',
  'access-control-expose-headers': 'content-range, x-supabase-api-version',
}

export const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
/** A one-page receipt with printed lines, so that a picture of it is never blank. */
export const PDF_BYTES = receiptPdf()
/** The same as a photo: dark lines on white paper, 240 x 360. */
export const RECEIPT_PNG = receiptPng(240, 360)

/** The printed lines, as shares of the page: [left, top, width, height]. */
function receiptLines(): Array<[number, number, number, number]> {
  const rows: Array<[number, number, number, number]> = [[0.2, 0.06, 0.6, 0.05]]
  for (let i = 0; i < 9; i++) rows.push([0.1, 0.2 + i * 0.065, 0.35 + ((i * 7) % 5) * 0.05, 0.025], [0.72, 0.2 + i * 0.065, 0.18, 0.025])
  rows.push([0.1, 0.81, 0.8, 0.008], [0.1, 0.85, 0.3, 0.04], [0.62, 0.85, 0.28, 0.04])
  return rows
}

function receiptPdf(): Buffer {
  const content = `0.15 g\n${receiptLines().map(([x, y, w, h]) => `${(x * 200).toFixed(1)} ${((1 - y - h) * 300).toFixed(1)} ${(w * 200).toFixed(1)} ${(h * 300).toFixed(1)} re f`).join('\n')}\n`
  const objects = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 300]/Contents 4 0 R>>', `<</Length ${content.length}>>\nstream\n${content}endstream`]
  let out = '%PDF-1.4\n'
  const offsets = objects.map((body, i) => {
    const at = out.length
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
    return at
  })
  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}`
  return Buffer.from(`${out}trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`)
}

function receiptPng(width: number, height: number): Buffer {
  // 8-bit greyscale, each row led by its filter byte.
  const raw = Buffer.alloc((width + 1) * height, 0xff)
  for (let y = 0; y < height; y++) raw[y * (width + 1)] = 0
  for (const [x, y, w, h] of receiptLines()) {
    for (let row = Math.round(y * height); row < Math.round((y + h) * height) || row === Math.round(y * height); row++) {
      raw.fill(0x28, row * (width + 1) + 1 + Math.round(x * width), row * (width + 1) + 1 + Math.round((x + w) * width))
    }
  }
  const crc = (bytes: Buffer) => {
    let c = 0xffffffff
    for (const b of bytes) {
      c ^= b
      for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0)
    }
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc(body), body.length + 4)
    return out
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

let seq = 9000
/**
 * One map tile as a drawing: land, water and a few roads, all worked out from the tile's own place in the grid, so the same tile is always the same
 * picture and neighbours differ. No tile server is ever asked.
 */
export function mapTileSvg(z: number, x: number, y: number): string {
  let seed = (Math.imul(x + 1, 73856093) ^ Math.imul(y + 1, 19349663) ^ Math.imul(z + 1, 83492791)) >>> 0
  const next = (max: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return (seed >>> 8) % max
  }
  const lake = `<ellipse cx="${40 + next(176)}" cy="${40 + next(176)}" rx="${24 + next(48)}" ry="${18 + next(36)}" fill="#aad3df"/>`
  const river = `<path d="M0 ${next(256)} C 80 ${next(256)} 170 ${next(256)} 256 ${next(256)}" fill="none" stroke="#aad3df" stroke-width="${6 + next(8)}"/>`
  const wood = `<rect x="${next(180)}" y="${next(180)}" width="${40 + next(60)}" height="${30 + next(60)}" rx="12" fill="#add19e"/>`
  const road = (colour: string, width: number) =>
    `<path d="M${next(256)} 0 L${next(256)} ${80 + next(96)} L${next(256)} 256" fill="none" stroke="${colour}" stroke-width="${width}"/>`
  const lane = `<path d="M0 ${next(256)} L256 ${next(256)}" fill="none" stroke="#ffffff" stroke-width="5"/>`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><rect width="256" height="256" fill="#f2efe9"/>${wood}${lake}${river}${lane}${road('#ffffff', 7)}${road('#f9d27a', 9)}</svg>`
}

export const newId = () => `00000000-0000-4000-9000-${String(++seq).padStart(12, '0')}`
const now = () => new Date().toISOString()

export function fakeJwt(sub: string, n = 1): string {
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
  return `${enc({ alg: 'HS256', typ: 'JWT' })}.${enc({ sub, role: 'authenticated', aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600, n, fake_e2e_token: true })}.ZmFrZQ`
}

export function sessionFor(user: Row, n = 1) {
  return {
    access_token: fakeJwt(user.id, n),
    refresh_token: `fake-refresh-${user.id}-${n}`,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: authUser(user),
  }
}

export function authUser(u: Row) {
  return { id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, app_metadata: { provider: 'email' }, user_metadata: {}, identities: [], created_at: u.created_at, updated_at: u.created_at }
}

/** [table, embed name or target table] -> how the rows join. */
const RELATIONS: Record<string, { table: string; from: string; to: string; many: boolean }> = {
  'trip_participants.user': { table: 'users', from: 'user_id', to: 'id', many: false },
  'trip_participants.trips': { table: 'trips', from: 'trip_id', to: 'id', many: false },
  'expenses.payer': { table: 'users', from: 'paid_by', to: 'id', many: false },
  'expenses.splits': { table: 'expense_splits', from: 'id', to: 'expense_id', many: true },
  'expenses.line_items': { table: 'expense_line_items', from: 'id', to: 'expense_id', many: true },
  'expenses.claims': { table: 'expense_item_claims', from: 'id', to: 'expense_id', many: true },
  'expenses.allocation_links': { table: 'expense_allocation_links', from: 'id', to: 'expense_id', many: true },
  'expenses.option_selections': { table: 'options', from: 'option_id', to: 'id', many: false },
  'planning_sections.options': { table: 'options', from: 'id', to: 'section_id', many: true },
  'options.selections': { table: 'selections', from: 'id', to: 'option_id', many: true },
  'options.planning_sections': { table: 'planning_sections', from: 'section_id', to: 'id', many: false },
  'option_votes.options': { table: 'options', from: 'option_id', to: 'id', many: false },
  'selections.options': { table: 'options', from: 'option_id', to: 'id', many: false },
  'selections.user': { table: 'users', from: 'user_id', to: 'id', many: false },
  'option_votes.user': { table: 'users', from: 'user_id', to: 'id', many: false },
  'expense_splits.user': { table: 'users', from: 'user_id', to: 'id', many: false },
  'expense_item_claims.user': { table: 'users', from: 'user_id', to: 'id', many: false },
  'question_passes.planning_sections': { table: 'planning_sections', from: 'section_id', to: 'id', many: false },
  'trip_actions.trip_action_completions': { table: 'trip_action_completions', from: 'id', to: 'action_id', many: true },
  'trip_notes.user': { table: 'users', from: 'user_id', to: 'id', many: false },
  'activity_feed.user': { table: 'users', from: 'actor', to: 'id', many: false },
}

interface Selected {
  name: string
  target: string
  children: Selected[]
}

/** The embedded resources of a `select=` string (plain columns are ignored: every column is returned). */
function parseEmbeds(select: string): Selected[] {
  const parts: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of select) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) {
      parts.push(cur)
      cur = ''
    } else cur += ch
  }
  parts.push(cur)
  const out: Selected[] = []
  for (const part of parts) {
    const open = part.indexOf('(')
    if (open < 0) continue
    const head = part.slice(0, open).trim()
    const [alias, rest] = head.includes(':') ? head.split(':') : [head, head]
    const target = rest.split('!')[0].trim()
    out.push({ name: alias.split('!')[0].trim(), target, children: parseEmbeds(part.slice(open + 1, part.lastIndexOf(')'))) })
  }
  return out
}

function embed(db: Db, table: string, row: Row, embeds: Selected[]): Row {
  if (embeds.length === 0) return row
  const out: Row = { ...row }
  for (const e of embeds) {
    const rel =
      RELATIONS[`${table}.${e.name}`] ??
      RELATIONS[`${table}.${e.target}`] ??
      (db[e.target] ? (`${e.target.replace(/s$/, '')}_id` in row ? { table: e.target, from: `${e.target.replace(/s$/, '')}_id`, to: 'id', many: false } : { table: e.target, from: 'id', to: `${table.replace(/s$/, '')}_id`, many: true }) : null)
    if (!rel) {
      out[e.name] = null
      continue
    }
    const matches = (db[rel.table] ?? []).filter((r) => row[rel.from] != null && r[rel.to] === row[rel.from]).map((r) => embed(db, rel.table, r, e.children))
    out[e.name] = rel.many ? matches : (matches[0] ?? null)
  }
  return out
}

function parseList(v: string): string[] {
  return v
    .replace(/^\(/, '')
    .replace(/\)$/, '')
    .split(',')
    .map((s) => s.replace(/^"|"$/g, ''))
}

function matchFilter(value: unknown, expr: string): boolean {
  const dot = expr.indexOf('.')
  const op = expr.slice(0, dot)
  const arg = expr.slice(dot + 1)
  if (op === 'not') return !matchFilter(value, arg)
  const s = value == null ? null : String(value)
  if (op === 'eq') return s === arg
  if (op === 'neq') return s !== null && s !== arg
  if (op === 'in') return s !== null && parseList(arg).includes(s)
  if (op === 'is') return arg === 'null' ? value == null : s === arg
  if (op === 'gt') return s !== null && s > arg
  if (op === 'gte') return s !== null && s >= arg
  if (op === 'lt') return s !== null && s < arg
  if (op === 'lte') return s !== null && s <= arg
  if (op === 'ilike' || op === 'like') return s !== null && new RegExp(`^${arg.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/[*%]/g, '.*')}$`, op === 'ilike' ? 'i' : '').test(s)
  if (op === 'cs') return Array.isArray(value) && parseList(arg.replace(/[{}]/g, '')).every((x) => value.includes(x))
  return true
}

const CONTROL = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns', 'or', 'and'])

function filterRows(rows: Row[], params: URLSearchParams): Row[] {
  let out = rows
  for (const [key, expr] of params) {
    if (CONTROL.has(key) || key.includes('.')) continue
    out = out.filter((r) => matchFilter(r[key], expr))
  }
  return out
}

function sortRows(rows: Row[], order: string | null): Row[] {
  if (!order) return rows
  const keys = order.split(',').map((k) => {
    const [col, dir] = k.split('.')
    return { col, sign: dir === 'desc' ? -1 : 1 }
  })
  return [...rows].sort((a, b) => {
    for (const { col, sign } of keys) {
      const x = a[col] ?? ''
      const y = b[col] ?? ''
      if (x !== y) return (x < y ? -1 : 1) * sign
    }
    return 0
  })
}

export class MockBackend {
  db: Db = makeDb()
  writes: Write[] = []
  unhandled: string[] = []
  /** Requests that tried to leave localhost for a host that is not mocked. Must stay empty. */
  leaks: string[] = []
  overrides: Override[] = []
  /** Access tokens the backend refuses with 401. */
  expiredTokens = new Set<string>()
  refreshCount = 0
  signedOut = 0
  /** Which person the bearer token belongs to. */
  currentUserId: string = ID.olive
  log: string[] = []
  /** Set when a test pins the browser clock, so new sessions are still valid by it. */
  clock?: string
  /** Requests being answered now (anything the mock answers; the app's own files are not the mock's), and when one last arrived or was answered. */
  openRequests = 0
  lastRequestAt = 0
  private open = new Map<number, string>()
  private opened = 0

  /** What is still waiting for an answer, as "GET rest/trips". */
  pending(): string[] {
    return [...this.open.values()]
  }

  user(id = this.currentUserId): Row {
    return this.db.users.find((u) => u.id === id)!
  }

  override(o: Override) {
    this.overrides.push(o)
  }

  writesTo(target: string): Write[] {
    return this.writes.filter((w) => w.target === target)
  }

  async install(context: BrowserContext) {
    await context.route('**/*', (route) => this.handle(route))
  }

  /** Answers one intercepted request (also used on its own by a context that only intercepts the mock host). */
  async handle(route: Route) {
    const request = route.request()
    const url = new URL(request.url())
    if (url.hostname === 'localhost' || url.protocol === 'blob:' || url.protocol === 'data:') return route.fallback()
    const n = ++this.opened
    this.open.set(n, `${request.method()} ${url.hostname}${url.pathname}`)
    this.openRequests = this.open.size
    this.lastRequestAt = Date.now()
    try {
      await this.answer(route, request, url)
    } finally {
      this.open.delete(n)
      this.openRequests = this.open.size
      this.lastRequestAt = Date.now()
    }
  }

  private async answer(route: Route, request: Request, url: URL) {
    if (/^[abc]\.tile\.openstreetmap\.org$/.test(url.hostname)) {
      const [z, x, y] = url.pathname.split('/').slice(1).map((part) => parseInt(part, 10) || 0)
      return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: mapTileSvg(z, x, y), headers: CORS })
    }
    if (url.hostname === 'nominatim.openstreetmap.org') return this.json(route, [])
    if (url.hostname === 'api.frankfurter.app') return this.json(route, { amount: 1, base: url.searchParams.get('from') ?? 'GBP', date: url.pathname.slice(1), rates: { GBP: 0.005, EUR: 1.2, JPY: 190, USD: 1.3 } })
    if (url.hostname === 'open.er-api.com') return this.json(route, { result: 'success', rates: { GBP: 0.005, EUR: 1.2, JPY: 190, USD: 1.3 } })
    if (url.hostname === 'cdn.jsdelivr.net') return this.json(route, { gbp: 'British Pound', eur: 'Euro', jpy: 'Japanese Yen', usd: 'US Dollar' })
    if (url.origin !== SUPABASE_URL) {
      this.leaks.push(request.url())
      return route.abort('blockedbyclient')
    }
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS })
    try {
      await this.supabase(route, request, url)
    } catch (err) {
      // The page may close while an answer is held back.
      this.log.push(`mock error ${url.pathname}: ${String(err)}`)
    }
  }

  private json(route: Route, body: unknown, status = 200, headers: Record<string, string> = {}) {
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body), headers: { ...CORS, ...headers } })
  }

  private async supabase(route: Route, request: Request, url: URL) {
    const method = request.method()
    const path = url.pathname
    let body: any = null
    try {
      body = request.postDataJSON()
    } catch {
      body = request.postData()
    }
    const target = path.startsWith('/rest/v1/rpc/')
      ? `rpc/${path.slice(13)}`
      : path.startsWith('/rest/v1/')
        ? `rest/${path.slice(9)}`
        : path.startsWith('/functions/v1/')
          ? `functions/${path.slice(14)}`
          : path.slice(1)
    this.log.push(`${method} ${target}${url.search}`)

    const auth = request.headers()['authorization']?.replace(/^Bearer /i, '')
    if (auth && this.expiredTokens.has(auth) && !path.startsWith('/auth/')) return this.json(route, { code: 'PGRST301', message: 'JWT expired' }, 401)

    const override = this.overrides.find((o) => o.match(target, method, body))
    if (override) {
      if (override.times !== undefined && --override.times <= 0) this.overrides.splice(this.overrides.indexOf(override), 1)
      if (override.delay) await new Promise((r) => setTimeout(r, override.delay))
      if (override.abort) {
        if (method !== 'GET' && method !== 'HEAD') this.writes.push({ method, target, body })
        return route.abort('failed')
      }
      if (override.status !== undefined || override.body !== undefined) {
        if (method !== 'GET' && method !== 'HEAD') this.writes.push({ method, target, body })
        return this.json(route, override.body === undefined ? {} : override.body, override.status ?? 200)
      }
    }

    if (path.startsWith('/auth/v1/')) return this.auth(route, method, path.slice(9), url, body)
    if (path.startsWith('/storage/v1/')) return this.storage(route, method, path.slice(12), body)
    if (path.startsWith('/functions/v1/')) {
      this.writes.push({ method, target, body })
      return this.fn(route, path.slice(14), body)
    }
    if (target.startsWith('rpc/')) return this.rpc(route, target.slice(4), body ?? {})
    if (target.startsWith('rest/')) return this.rest(route, request, method, target.slice(5), url, body)
    this.unhandled.push(`${method} ${path}`)
    return this.json(route, { message: 'not mocked' }, 404)
  }

  private auth(route: Route, method: string, path: string, url: URL, body: any) {
    if (path === 'token') {
      if (url.searchParams.get('grant_type') === 'refresh_token') this.refreshCount++
      const who = url.searchParams.get('grant_type') === 'password' ? (this.db.users.find((u) => u.email === body?.email) ?? this.user()) : this.user()
      this.currentUserId = who.id
      const session = sessionFor(who, 100 + this.refreshCount)
      if (this.clock) session.expires_at = Math.floor(Date.parse(this.clock) / 1000) + 86_400
      return this.json(route, session)
    }
    if (path === 'user') return this.json(route, authUser(this.user()))
    if (path === 'logout') {
      this.signedOut++
      return route.fulfill({ status: 204, headers: CORS })
    }
    if (path === 'otp' || path === 'recover' || path === 'resend') return this.json(route, {})
    if (path === 'verify' || path === 'signup') return this.json(route, sessionFor(this.user()))
    this.unhandled.push(`${method} auth/${path}`)
    return this.json(route, {}, 404)
  }

  private storage(route: Route, method: string, path: string, _body: any) {
    if (path.startsWith('object/sign/')) {
      if (method === 'POST') return this.json(route, { signedURL: `/${path}?token=fake-signed` })
      const isPdf = path.endsWith('.pdf')
      return route.fulfill({ status: 200, contentType: isPdf ? 'application/pdf' : 'image/png', body: isPdf ? PDF_BYTES : RECEIPT_PNG, headers: CORS })
    }
    if (method === 'POST' || method === 'PUT') {
      this.writes.push({ method, target: `storage/${path}`, body: null })
      return this.json(route, { Key: path.replace(/^object\//, ''), Id: newId() })
    }
    if (method === 'DELETE') return this.json(route, [])
    return route.fulfill({ status: 200, contentType: 'image/png', body: RECEIPT_PNG, headers: CORS })
  }

  private fn(route: Route, name: string, body: any) {
    if (name === 'payment-confirm') {
      return this.json(route, {
        state: body?.action === 'confirm' ? 'confirmed' : 'valid',
        payment: { payerName: 'Pat', receiverName: 'Olive', amount: 25, currency: 'GBP', formatted: '£25.00', tripName: 'Harbour Settled', tripId: ID.tripDone, note: null },
      })
    }
    if (name === 'receipt-claim') {
      return this.json(route, {
        state: 'ok',
        receipt: {
          expense: { id: ID.expReceipt, trip_id: ID.tripPlan, trip_name: 'Alpine Planning', title: 'Izakaya receipt', currency: 'GBP', payer_first_name: 'Olive' },
          me: { first_name: 'Pat', is_payer: false },
          on_receipt: true,
          response: null,
          deadline: null,
          closed_at: null,
          frozen: false,
          editable: true,
          my_items: [],
          available_items: [{ line_item_id: this.db.expense_line_items[0].id, name: 'Yakitori', total: 20, others: [] }],
          my_total: 0,
          my_leftover_total: 0,
        },
      })
    }
    if (name === 'invite-signup') return this.json(route, { ok: true, tripName: 'Alpine Planning', trip_name: 'Alpine Planning' })
    if (name === 'payment-notice' || name === 'receipt-notice') return this.json(route, { ok: true, sent: 1 })
    if (name === 'admin-invitation-account') return this.json(route, { accounts: [] })
    if (name === 'parse-receipt') return this.json(route, { success: true, data: parsedReceipt() })
    if (name === 'trip-chat') {
      // The sheet reloads the thread after the stream, so the answer is stored as the real function stores it.
      for (const [role, content] of [['user', body?.message], ['assistant', 'You fly out on the first day.']]) {
        this.db.trip_chat_messages.push({ id: newId(), trip_id: body?.tripId, role, content, user_id: this.currentUserId, thread_user_id: this.currentUserId, turn_id: body?.turnId ?? null, metadata: null, actions_executed: null, had_write_actions: false, created_at: now() })
      }
      const events = [{ type: 'status', label: 'Checking your to-dos' }, { type: 'text', text: 'You fly out on the first day.' }, { type: 'done', message: 'You fly out on the first day.', message_id: newId(), actions: [] }]
      return route.fulfill({ status: 200, contentType: 'text/event-stream', body: events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''), headers: CORS })
    }
    this.unhandled.push(`function ${name}`)
    return this.json(route, { error: 'not mocked' }, 404)
  }

  private rest(route: Route, request: Request, method: string, table: string, url: URL, body: any) {
    const rows = (this.db[table] ??= [])
    const headers = request.headers()
    const wantsObject = (headers['accept'] ?? '').includes('vnd.pgrst.object')
    const prefer = headers['prefer'] ?? ''
    const embeds = parseEmbeds(url.searchParams.get('select') ?? '')
    let result: Row[]

    if (method === 'GET' || method === 'HEAD') {
      const all = sortRows(filterRows(rows, url.searchParams), url.searchParams.get('order'))
      const offset = Number(url.searchParams.get('offset') ?? 0)
      const limit = url.searchParams.get('limit')
      result = all.slice(offset, limit === null ? undefined : offset + Number(limit))
      const range = `${result.length ? `${offset}-${offset + result.length - 1}` : '*'}/${prefer.includes('count') ? all.length : '*'}`
      if (method === 'HEAD') return route.fulfill({ status: 200, headers: { ...CORS, 'content-range': range } })
      return this.respond(route, table, result, embeds, wantsObject, 200, { 'content-range': range })
    }

    this.writes.push({ method, target: `rest/${table}`, body })
    if (method === 'POST') {
      const incoming: Row[] = Array.isArray(body) ? body : [body]
      const conflict = url.searchParams.get('on_conflict')?.split(',')
      result = incoming.map((r) => {
        const existing = rows.find((x) => (conflict ? conflict.every((c) => x[c] === r[c]) : r.id !== undefined && x.id === r.id))
        if (existing) {
          if (prefer.includes('resolution=merge')) Object.assign(existing, r)
          return existing
        }
        const row = { id: newId(), created_at: now(), updated_at: now(), ...r }
        rows.push(row)
        return row
      })
    } else if (method === 'PATCH') {
      result = filterRows(rows, url.searchParams)
      for (const r of result) Object.assign(r, body, { updated_at: now() })
    } else {
      result = filterRows(rows, url.searchParams)
      this.db[table] = rows.filter((r) => !result.includes(r))
    }
    // `count: 'exact'` on a write: supabase-js reads how many rows changed from content-range.
    const counted: Record<string, string> = prefer.includes('count') ? { 'content-range': `*/${result.length}` } : {}
    if (!prefer.includes('return=representation')) return route.fulfill({ status: method === 'POST' ? 201 : 204, headers: { ...CORS, ...counted } })
    return this.respond(route, table, result, embeds, wantsObject, method === 'POST' ? 201 : 200)
  }

  private respond(route: Route, table: string, result: Row[], embeds: Selected[], wantsObject: boolean, status: number, headers: Record<string, string> = {}) {
    const out = result.map((r) => embed(this.db, table, r, embeds))
    if (!wantsObject) return this.json(route, out, status, headers)
    if (out.length !== 1) return this.json(route, { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: `The result contains ${out.length} rows`, hint: null }, 406)
    return this.json(route, out[0], status, headers)
  }

  private rpc(route: Route, name: string, args: any) {
    const db = this.db
    const me = this.currentUserId
    const write = () => this.writes.push({ method: 'POST', target: `rpc/${name}`, body: args })
    const ok = (body: unknown) => this.json(route, body)
    switch (name) {
      case 'get_trip_essentials':
        return ok(null)
      case 'my_dashboard':
        return ok(
          db.trips
            .filter((t) => db.trip_participants.some((p) => p.trip_id === t.id && p.user_id === me && p.active))
            .map((t) => {
              const people = db.trip_participants.filter((p) => p.trip_id === t.id && p.active)
              return {
                trip: t,
                is_member: true,
                my_role: people.find((p) => p.user_id === me)!.role,
                going: people.filter((p) => p.confirmation_status === 'confirmed').length,
                invited: people.filter((p) => p.confirmation_status === 'pending').length,
                participant_count: people.length,
                capacity: t.capacity_limit,
                attention: 0,
              }
            })
        )
      case 'get_chat_availability':
        return ok({ chat: true, actions: true, can_manage: true, can_force_on: true, trip: { chat: 'inherit', actions: 'inherit' }, site: { mode: 'actions', actions_scope: 'all' } })
      case 'admin_get_chat_settings':
        return ok({ mode: 'actions', actions_scope: 'all', updated_at: now(), trips: db.trips.map((t) => ({ trip_id: t.id, name: t.name, start_date: t.start_date, end_date: t.end_date, chat: 'inherit', actions: 'inherit', effective_chat: true, effective_actions: true })) })
      case 'admin_health':
        return ok({
          generated_at: now(),
          checks: [
            { key: 'reminders', title: 'Reminder emails', status: 'green', summary: 'Ran this hour.', todo: '', details: {} },
            { key: 'client_errors', title: 'Errors in browsers', status: 'amber', summary: '1 error today.', todo: 'Look at the list.', details: { by_message: [{ message: 'Fixture error', count: 1, versions: ['dev'] }] } },
          ],
        })
      case 'admin_ai_usage_summary':
        return ok([])
      case 'get_invitation_preview':
        return ok([{ trip_name: 'Alpine Planning', location: 'Niseko', start_date: db.trips[0].start_date, end_date: db.trips[0].end_date, accent_seed: ID.tripPlan, estimated_cost: 500, cost_currency: 'GBP', confirmed_count: 3, organizer_first_name: 'Olive', dates_pending: (db.trips[0].chase_settings as { dates_pending?: boolean } | null)?.dates_pending === true }])
      case 'log_client_error':
        return ok(null)
      case 'set_my_time_zone':
      case 'mark_chat_seen':
      case 'new_chat':
        write()
        return ok(null)
      case 'list_trip_invitations':
        return ok(db.invitations.filter((i) => i.trip_id === args.p_trip_id))
      case 'create_trip_invitation': {
        write()
        const row = { id: newId(), trip_id: args.p_trip_id, code: 'LINKCODE1', created_by: me, created_by_name: this.user().full_name, created_at: now(), expires_at: new Date(Date.now() + 14 * 86_400_000).toISOString(), max_uses: 30, current_uses: 0, revoked_at: null, multi_use: true, state: 'live' }
        db.invitations.push(row)
        return ok([{ invitation_id: row.id, code: row.code, expires_at: row.expires_at, max_uses: 30 }])
      }
      case 'revoke_invitation': {
        write()
        const inv = db.invitations.find((i) => i.id === args.p_id)
        if (inv) Object.assign(inv, { state: 'revoked', revoked_at: now() })
        return ok(null)
      }
      case 'list_addable_people':
        return ok([])
      case 'get_invitation_admin_details':
        return ok([])
      case 'offer_waitlist_place': {
        write()
        const p = db.trip_participants.find((x) => x.trip_id === args.p_trip_id && x.user_id === args.p_user_id)!
        p.waitlist_offer_expires_at = new Date(Date.now() + 48 * 3_600_000).toISOString()
        return ok({ expires_at: p.waitlist_offer_expires_at })
      }
      case 'withdraw_waitlist_offer': {
        write()
        const p = db.trip_participants.find((x) => x.trip_id === args.p_trip_id && x.user_id === args.p_user_id)!
        p.waitlist_offer_expires_at = null
        return ok(null)
      }
      case 'save_expense': {
        write()
        const existing = db.expenses.find((e) => e.id === args.p_client_id)
        const stamp = now()
        if (existing && !args.p_expected_updated_at) return ok({ id: existing.id, created: false, replayed: true, updated_at: existing.updated_at })
        if (existing && args.p_expected_updated_at !== existing.updated_at) return this.stale(route)
        if (existing) Object.assign(existing, args.p_expense, { updated_at: stamp })
        else db.expenses.push({ status: null, receipt_url: null, option_id: null, currency: 'GBP', category: 'other', ...args.p_expense, id: args.p_client_id, created_at: stamp, updated_at: stamp })
        if (args.p_splits) {
          db.expense_splits = db.expense_splits.filter((s) => s.expense_id !== args.p_client_id)
          db.expense_splits.push(...args.p_splits.map((s: Row) => ({ id: newId(), expense_id: args.p_client_id, created_at: stamp, ...s })))
        }
        return ok({ id: args.p_client_id, created: !existing, replayed: false, updated_at: stamp })
      }
      case 'create_itemised_expense': {
        write()
        // As the database does: the total is the sum of the items, whatever the header says.
        const id = args.p_client_id
        const replayed = db.expenses.some((e) => e.id === id)
        const stamp = now()
        if (!replayed) {
          const amount = args.p_lines.reduce((sum: number, l: Row) => sum + Number(l.total_amount), 0)
          db.expenses.push({ receipt_url: null, option_id: null, category: 'other', ...args.p_expense, id, amount, status: 'unallocated', ai_parsed: true, created_at: stamp, updated_at: stamp })
          db.expense_line_items.push(...args.p_lines.map((l: Row, i: number) => ({ ...l, id: newId(), expense_id: id, line_number: i + 1, created_at: stamp })))
          db.expense_allocation_links.push({ id: newId(), expense_id: id, trip_id: args.p_expense.trip_id, code: args.p_code, expires_at: null, created_by: me, created_at: stamp })
        }
        return ok({ id, code: args.p_code, description: args.p_expense.description, created: !replayed, replayed, updated_at: stamp })
      }
      // The writes that move an expense's version (`updated_at`), and the two that refuse an old one, as the database does.
      case 'set_my_receipt_claims': {
        write()
        for (const l of args.p_lines as Row[]) {
          db.expense_item_claims = db.expense_item_claims.filter((c) => !(c.line_item_id === l.line_item_id && c.user_id === me))
          const item = db.expense_line_items.find((x) => x.id === l.line_item_id)!
          if (l.quantity > 0) db.expense_item_claims.push({ id: newId(), expense_id: args.p_expense_id, line_item_id: l.line_item_id, user_id: me, quantity_claimed: l.quantity, amount_owed: (item.total_amount / item.quantity) * l.quantity, leftover_quantity: 0, leftover_amount: 0, source: 'self', created_by: me, claimed_at: now() })
        }
        this.touch(args.p_expense_id)
        return ok({ expense_id: args.p_expense_id })
      }
      case 'respond_to_receipt': {
        write()
        db.expense_claim_responses = db.expense_claim_responses.filter((r) => !(r.expense_id === args.p_expense_id && r.user_id === me))
        if (args.p_response !== 'undo') db.expense_claim_responses.push({ expense_id: args.p_expense_id, user_id: me, response: args.p_response, responded_at: now() })
        this.touch(args.p_expense_id)
        return ok({ expense_id: args.p_expense_id, response: args.p_response })
      }
      case 'share_receipt_leftovers': {
        if (!args.p_preview) {
          write()
          Object.assign(db.expenses.find((e) => e.id === args.p_expense_id)!, { leftover_mode: args.p_mode })
          this.touch(args.p_expense_id)
        }
        return ok({ expense_id: args.p_expense_id, unclaimed_total: 40, even_share: 20, people: [] })
      }
      case 'reitemize_expense': {
        const e = db.expenses.find((x) => x.id === args.p_expense_id)!
        if (args.p_expected_updated_at && args.p_expected_updated_at !== e.updated_at) return this.stale(route)
        const out = { expense_id: e.id, cleared_user_ids: [], reconfirm_user_ids: [], cleared_claims: 0, kept_claims: 0, leftovers_cleared: false, needs_link: false }
        if (args.p_preview) return ok(out)
        write()
        this.touch(e.id)
        return ok({ ...out, updated_at: e.updated_at })
      }
      case 'convert_to_plain_expense': {
        const e = db.expenses.find((x) => x.id === args.p_expense_id)!
        if (args.p_expected_updated_at !== e.updated_at) return this.stale(route)
        // As `save_expense`, which it hands the header to: a key it does not save is refused.
        const unknown = ['status', 'ai_parsed'].find((k) => k in args.p_expense)
        if (unknown) return this.json(route, { code: '22023', hint: 'bad_expense', message: `That expense has a field this version cannot save (${unknown}). Reload the page and try again.`, details: null }, 400)
        write()
        db.expense_line_items = db.expense_line_items.filter((l) => l.expense_id !== e.id)
        Object.assign(e, args.p_expense)
        this.touch(e.id)
        return ok({ id: e.id, updated_at: e.updated_at })
      }
      case 'ensure_claim_link':
        return ok({ code: db.expense_allocation_links.find((l) => l.expense_id === args.p_expense_id)?.code ?? args.p_code, created: false })
      case 'delete_expense': {
        write()
        const had = db.expenses.some((e) => e.id === args.p_expense_id)
        db.expenses = db.expenses.filter((e) => e.id !== args.p_expense_id)
        db.expense_splits = db.expense_splits.filter((x) => x.expense_id !== args.p_expense_id)
        return ok({ deleted: had, already: !had })
      }
      case 'set_payment_status':
      case 'dispute_payment': {
        write()
        const s = db.settlements.find((x) => x.id === args.p_settlement_id)!
        if (name === 'dispute_payment') Object.assign(s, { receipt_disputed_at: now() })
        else Object.assign(s, args.p_details, { status: args.p_to })
        return ok({ payment: s, changed: true })
      }
      case 'restore_expense': {
        write()
        const kept = this.deleted.get(args.p_expense_id)
        if (kept) {
          db.expenses.push(kept.expense)
          db.expense_splits.push(...kept.splits)
          this.deleted.delete(args.p_expense_id)
        }
        return ok({ restored: true, already: !kept, id: args.p_expense_id })
      }
      case 'record_payment': {
        write()
        const id = args.p_client_id
        const from = args.p_from_user ?? me
        const status = from === me ? 'marked_paid' : 'confirmed'
        const replayed = db.settlements.some((s) => s.id === id)
        if (!replayed) db.settlements.push({ id, trip_id: args.p_trip_id, from_user_id: from, to_user_id: args.p_to_user, amount: args.p_amount, currency: 'GBP', status, notes: args.p_note, payment_method: args.p_method, recorded_adhoc: true, receipt_disputed_at: null, last_retracted_at: null, settled_at: null, created_at: now(), created_by: me })
        return ok({ id, status, amount: args.p_amount, from_user_id: from, to_user_id: args.p_to_user, replayed, owes_minor: null })
      }
      case 'save_question': {
        write()
        const id = args.p_client_id ?? args.p_section?.id ?? newId()
        const replayed = db.planning_sections.some((s) => s.id === id)
        if (!replayed) db.planning_sections.push({ ...db.planning_sections[0], ...args.p_section, id, title: args.p_section?.title ?? 'New question', metadata: args.p_section?.metadata ?? null, created_at: now(), updated_at: now() })
        return ok({ id, section_id: id, created: !replayed, replayed, updated_at: now() })
      }
      case 'save_booking': {
        write()
        const id = args.p_client_id ?? newId()
        const replayed = db.bookings.some((b) => b.id === id)
        if (!replayed) db.bookings.push({ status: 'booked', currency: 'GBP', ...args.p_booking, id, created_at: now(), updated_at: now() })
        return ok({ id, booking_id: id, created: !replayed, replayed, updated_at: now() })
      }
      // What Profile, the trip menu and their sheets ask on opening; a test that cares overrides these.
      case 'calendar_links_list':
        return ok([])
      case 'account_deletion_check':
        return ok({ deleted: false, blockers: [] })
      case 'trip_leave_check':
        return ok({ can_leave: true, blockers: [] })
      case 'trip_delete_check': {
        // As the database does (_trip_delete_rule): a trip with money that other people have been part of is not deleted.
        const on = (rows: Row[] | undefined) => (rows ?? []).filter((r) => r.trip_id === args.p_trip_id)
        const people = on(db.trip_participants)
        const counts = { people: people.filter((p) => p.active !== false).length, expenses: on(db.expenses).length, payments: on(db.settlements).length }
        const creator = db.trips.find((t) => t.id === args.p_trip_id)?.created_by
        const reason = counts.expenses + counts.payments > 0 && people.some((p) => p.user_id !== creator) ? 'has_money' : null
        return ok({ can_delete: !reason, reason, override_available: false, counts })
      }
      case 'claim_todo':
        write()
        return ok(null)
      // Group messages do not go out (with 200, as the real database says it): no "put it in the next email" is offered.
      case 'group_updates_go_out':
        return ok(false)
      // Functions of the fourth batch: "not available", as a database without them answers. A test that needs one says so with an override.
      // The five that read people (names, addresses, payment details) always answer: the app reads people through nothing else.
      case 'tell_group':
      case 'set_reply_for':
      case 'set_email_choices':
      case 'save_trip_essential':
      case 'delete_trip_essential':
      case 'grant_trip_place':
        return this.missingFunction(route, name)
      case 'get_my_profile':
        return ok(db.users.filter((u) => u.id === me))
      case 'list_users_for_admin':
        return this.isAdmin(me) ? ok(db.users) : this.json(route, { code: '42501', hint: 'not_admin', message: 'Only a site admin can see this list.' }, 403)
      case 'get_trip_people':
        return ok(this.onTrip(args.p_trip_id).map(({ row, user }) => ({ user_id: user.id, full_name: user.full_name, first_name: user.first_name, last_name: user.last_name, avatar_url: user.avatar_url, avatar_data: user.avatar_data, on_trip: row.active })))
      case 'get_trip_emails':
        return this.isAdmin(me) || this.onTrip(args.p_trip_id).some(({ row }) => row.user_id === me && row.active && row.role === 'organizer')
          ? ok(this.onTrip(args.p_trip_id).filter(({ row }) => row.active && !this.notJoined.has(row.user_id)).map(({ user }) => ({ user_id: user.id, email: user.email })))
          : this.json(route, { code: '42501', hint: 'not_organizer', message: 'Only an organiser can see email addresses.' }, 403)
      case 'get_payees':
        return ok(
          db.users
            .filter((u) => args.p_ids.includes(u.id) && !this.hiddenPayees.has(u.id))
            .map((u) => {
              const own = ((db as Record<string, Row[]>).payment_handles ?? []).find((h) => h.user_id === u.id)
              return { user_id: u.id, handles: own?.handles ?? null, payment_details: u.payment_details, added_at: own?.added_at ?? null, changed_at: own?.changed_at ?? null }
            })
        )
      case 'get_unplaced_people':
        return ok([...this.unplaced].map((user_id) => ({ user_id })))
      default:
        this.unhandled.push(`rpc ${name}`)
        return this.missingFunction(route, name)
    }
  }

  /** People put on a trip by somebody who never used the link or said they may come (`get_trip_emails` leaves them out). */
  notJoined = new Set<string>()
  /** People whose payment details the viewer may not see (`get_payees` leaves them out). */
  hiddenPayees = new Set<string>()
  /** Going, but without a place given by an organiser (`get_unplaced_people`). */
  unplaced = new Set<string>()

  private isAdmin(userId: string) {
    return this.db.users.find((u) => u.id === userId)?.role === 'admin'
  }

  private onTrip(tripId: string) {
    return this.db.trip_participants.flatMap((row) => {
      const user = this.db.users.find((u) => u.id === row.user_id)
      return row.trip_id === tripId && user ? [{ row, user }] : []
    })
  }

  private missingFunction(route: Route, name: string) {
    return this.json(route, { code: 'PGRST202', message: `Could not find the function public.${name}(args) in the schema cache` }, 404)
  }

  private touch(expenseId: string) {
    const e = this.db.expenses.find((x) => x.id === expenseId)!
    e.updated_at = new Date(Math.max(Date.now(), Date.parse(e.updated_at) + 1)).toISOString()
  }

  private stale(route: Route) {
    return this.json(route, { code: 'P0001', hint: 'stale', message: 'Someone else changed this expense while you were editing it. Reload it and make your change again.', details: null }, 400)
  }

  /** Rows of deleted expenses, so `restore_expense` can put them back. */
  private deleted = new Map<string, { expense: Row; splits: Row[] }>()

  /** Call before a delete is expected, so it can be undone. */
  rememberForUndo(expenseId: string) {
    const expense = this.db.expenses.find((e) => e.id === expenseId)
    if (expense) this.deleted.set(expenseId, { expense: { ...expense }, splits: this.db.expense_splits.filter((s) => s.expense_id === expenseId) })
  }
}

export function parsedReceipt(extra: Record<string, unknown> = {}) {
  return {
    vendor_name: 'Fixture Noodle Bar',
    receipt_date: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10),
    currency: 'GBP',
    expense_category: 'food',
    vat_inclusive: true,
    subtotal: 18.4,
    total: 18.4,
    line_items: [{ line_number: 1, name_original: 'Ramen', name_english: 'Ramen', quantity: 2, unit_price: 9.2, subtotal: 18.4, tax_amount: 0, service_amount: 0, total_amount: 18.4 }],
    total_matches: true,
    overall_confidence: 0.95,
    review_lines: [],
    ...extra,
  }
}
