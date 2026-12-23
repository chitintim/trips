// An in-memory stand-in for the Supabase client, just big enough for the reminder engine's tests: select / insert / update / upsert / delete with
// eq, neq, in, is, not, gt, gte, lt, lte, order, range, limit, single, maybeSingle. It behaves like PostgREST where it matters for this job:
//  - a list read WITHOUT .range() is cut at `maxRows` (1000), silently, exactly the trap the engine has to avoid;
//  - notifications.dedupe_key is unique (a second insert fails with code 23505);
//  - a table can be told to lack a column (a migration not applied yet): selecting it fails with 42703.
// Embedded selects (`trips!inner(...)`) are NOT supported: the engine reads flat.
import type { EmailMessage, EmailSender, EmailSendReceipt } from '../_shared/emailSender.ts'
import { EmailSendError } from '../_shared/emailSender.ts'

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>
type Err = { code?: string; message: string } | null

export interface FakeDbOptions {
  maxRows?: number
  /** table -> columns that do not exist */
  missingColumns?: Record<string, string[]>
  /** table -> unique column */
  unique?: Record<string, string[]>
}

let idCounter = 0
export const newId = (): string => `00000000-0000-4000-8000-${String(++idCounter).padStart(12, '0')}`

export class FakeDb {
  tables: Record<string, Row[]> = {}
  maxRows: number
  missingColumns: Record<string, string[]>
  unique: Record<string, string[]>
  /** Every write, in order, for assertions: { table, op, row } */
  writes: Array<{ table: string; op: 'insert' | 'update' | 'delete' | 'upsert'; row: Row }> = []
  /** One-off failures: { table, op } -> error returned once */
  failures: Array<{ table: string; op: string; error: { code?: string; message: string }; times: number }> = []

  constructor(seed: Record<string, Row[]> = {}, opts: FakeDbOptions = {}) {
    for (const [t, rows] of Object.entries(seed)) this.tables[t] = rows.map((r) => ({ ...r }))
    this.maxRows = opts.maxRows ?? 1000
    this.missingColumns = opts.missingColumns ?? {}
    this.unique = { notifications: ['dedupe_key'], ...(opts.unique ?? {}) }
  }

  rows(table: string): Row[] { return (this.tables[table] ??= []) }
  from(table: string): Query { return new Query(this, table) }
  /** Database functions a test wants to exist. Any other call answers "function does not exist", as an older database would. */
  rpcs: Record<string, (args: Record<string, unknown>) => unknown> = {}
  rpc(fn?: string, args: Record<string, unknown> = {}): Promise<{ data: unknown; error: { code: string; message: string } | null }> {
    const known = fn ? this.rpcs[fn] : undefined
    return Promise.resolve(known ? { data: known(args), error: null } : { data: null, error: { code: '42883', message: 'function does not exist' } })
  }
  failOnce(table: string, op: string, error: { code?: string; message: string }, times = 1): void { this.failures.push({ table, op, error, times }) }
  takeFailure(table: string, op: string): Err {
    const f = this.failures.find((x) => x.table === table && x.op === op && x.times > 0)
    if (!f) return null
    f.times--
    return f.error
  }
}

type Filter = (r: Row) => boolean

class Query implements PromiseLike<{ data: Row[] | Row | null; error: Err }> {
  private filters: Filter[] = []
  private op: 'select' | 'insert' | 'update' | 'delete' | 'upsert' = 'select'
  private payload: Row | Row[] | null = null
  private cols = '*'
  private returning = false
  private orderBy: Array<{ col: string; asc: boolean }> = []
  private from_: number | null = null
  private to_: number | null = null
  private limit_: number | null = null
  private single_: 'single' | 'maybe' | null = null
  private upsertOpts: { onConflict?: string; ignoreDuplicates?: boolean } = {}

  constructor(private db: FakeDb, private table: string) {}

  select(cols = '*'): this { if (this.op === 'select') this.cols = cols; else this.returning = true; return this }
  insert(rows: Row | Row[]): this { this.op = 'insert'; this.payload = rows; return this }
  update(patch: Row): this { this.op = 'update'; this.payload = patch; return this }
  upsert(rows: Row | Row[], opts: { onConflict?: string; ignoreDuplicates?: boolean } = {}): this { this.op = 'upsert'; this.payload = rows; this.upsertOpts = opts; return this }
  delete(): this { this.op = 'delete'; return this }
  eq(c: string, v: unknown): this { return this.f((r) => r[c] === v) }
  neq(c: string, v: unknown): this { return this.f((r) => r[c] !== v) }
  in(c: string, vs: unknown[]): this { return this.f((r) => vs.includes(r[c])) }
  is(c: string, v: null | boolean): this { return this.f((r) => (v === null ? r[c] === null || r[c] === undefined : r[c] === v)) }
  not(c: string, op: string, v: unknown): this {
    if (op === 'is') return this.f((r) => (v === null ? r[c] !== null && r[c] !== undefined : r[c] !== v))
    return this.f((r) => r[c] !== v)
  }
  gt(c: string, v: unknown): this { return this.f((r) => r[c] != null && cmp(r[c], v) > 0) }
  gte(c: string, v: unknown): this { return this.f((r) => r[c] != null && cmp(r[c], v) >= 0) }
  lt(c: string, v: unknown): this { return this.f((r) => r[c] != null && cmp(r[c], v) < 0) }
  lte(c: string, v: unknown): this { return this.f((r) => r[c] != null && cmp(r[c], v) <= 0) }
  like(c: string, pattern: string): this { const re = new RegExp('^' + pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*') + '$'); return this.f((r) => re.test(String(r[c] ?? ''))) }
  order(c: string, o: { ascending?: boolean } = {}): this { this.orderBy.push({ col: c, asc: o.ascending !== false }); return this }
  range(a: number, b: number): this { this.from_ = a; this.to_ = b; return this }
  limit(n: number): this { this.limit_ = n; return this }
  single(): this { this.single_ = 'single'; return this }
  maybeSingle(): this { this.single_ = 'maybe'; return this }
  private f(fn: Filter): this { this.filters.push(fn); return this }

  then<A, B>(onfulfilled?: ((v: { data: Row[] | Row | null; error: Err }) => A | PromiseLike<A>) | null, onrejected?: ((e: unknown) => B | PromiseLike<B>) | null): Promise<A | B> {
    return Promise.resolve(this.run()).then(onfulfilled, onrejected)
  }

  private run(): { data: Row[] | Row | null; error: Err } {
    const { db, table } = this
    const injected = db.takeFailure(table, this.op)
    if (injected) return { data: null, error: injected }
    const missing = db.missingColumns[table] ?? []
    const named = this.cols === '*' ? [] : this.cols.split(',').map((c) => c.trim())
    if (this.op === 'select' && named.some((c) => missing.includes(c))) return { data: null, error: { code: '42703', message: `column ${table}.${named.find((c) => missing.includes(c))} does not exist` } }
    const matches = () => db.rows(table).filter((r) => this.filters.every((f) => f(r)))

    if (this.op === 'insert' || this.op === 'upsert') {
      const list = Array.isArray(this.payload) ? this.payload : [this.payload as Row]
      const out: Row[] = []
      for (const raw of list) {
        const row = { id: raw.id ?? newId(), ...(table === 'notifications' ? { sent_at: new Date().toISOString() } : {}), ...raw }
        const keyCols = this.op === 'upsert' && this.upsertOpts.onConflict ? this.upsertOpts.onConflict.split(',') : db.unique[table] ?? []
        const clash = keyCols.length > 0 && db.rows(table).find((r) => keyCols.every((c) => r[c] === row[c]))
        if (clash) {
          if (this.op === 'upsert' && this.upsertOpts.ignoreDuplicates) continue
          if (this.op === 'insert') return { data: null, error: { code: '23505', message: `duplicate key value violates unique constraint on ${keyCols.join(',')}` } }
          Object.assign(clash, row)
        } else db.rows(table).push(row)
        db.writes.push({ table, op: this.op, row })
        out.push(row)
      }
      return this.shape(this.returning ? out : null)
    }
    if (this.op === 'update') {
      const hit = matches()
      for (const r of hit) { Object.assign(r, this.payload); db.writes.push({ table, op: 'update', row: { ...(this.payload as Row) } }) }
      return this.shape(this.returning ? hit : null)
    }
    if (this.op === 'delete') {
      const hit = matches()
      db.tables[table] = db.rows(table).filter((r) => !hit.includes(r))
      for (const r of hit) db.writes.push({ table, op: 'delete', row: r })
      return { data: null, error: null }
    }
    let rows = matches()
    for (const o of [...this.orderBy].reverse()) rows = [...rows].sort((a, b) => (cmp(a[o.col], b[o.col])) * (o.asc ? 1 : -1))
    if (this.from_ !== null) rows = rows.slice(this.from_, (this.to_ ?? this.from_) + 1)
    else rows = rows.slice(0, this.limit_ ?? db.maxRows) // PostgREST's silent max_rows cut
    if (this.limit_ !== null && this.from_ !== null) rows = rows.slice(0, this.limit_)
    return this.shape(rows.map((r) => ({ ...r })))
  }

  private shape(rows: Row[] | null): { data: Row[] | Row | null; error: Err } {
    if (this.single_ && rows) {
      if (rows.length === 0) return this.single_ === 'maybe' ? { data: null, error: null } : { data: null, error: { code: 'PGRST116', message: 'no rows' } }
      if (rows.length > 1) return { data: null, error: { code: 'PGRST116', message: 'more than one row' } }
      return { data: { ...rows[0] }, error: null }
    }
    return { data: rows, error: null }
  }
}

function cmp(a: unknown, b: unknown): number {
  if (typeof a === 'string' && typeof b === 'string') {
    const da = Date.parse(a)
    const dbb = Date.parse(b)
    if (!Number.isNaN(da) && !Number.isNaN(dbb) && /\d{4}-\d{2}-\d{2}T/.test(a) && /\d{4}-\d{2}-\d{2}T/.test(b)) return da - dbb
    return a < b ? -1 : a > b ? 1 : 0
  }
  return (a as number) < (b as number) ? -1 : (a as number) > (b as number) ? 1 : 0
}

/** A sender that records what it was asked to send. `failWith` makes the next sends fail. */
export class FakeSender implements EmailSender {
  readonly channel = 'email'
  available = true
  sent: EmailMessage[] = []
  attempts = 0
  /** Fail the next N sends with this error; 0 = succeed. */
  failNext = 0
  failure: EmailSendError = new EmailSendError('resend', 503, true)
  delayMs = 0
  send(message: EmailMessage): Promise<EmailSendReceipt> {
    this.attempts++
    const go = (): EmailSendReceipt => {
      if (this.failNext > 0) { this.failNext--; throw this.failure }
      this.sent.push(message)
      return { provider: 'fake', providerMessageId: `msg-${this.sent.length}` }
    }
    return this.delayMs > 0 ? new Promise((r) => setTimeout(r, this.delayMs)).then(go) : Promise.resolve().then(go)
  }
}
