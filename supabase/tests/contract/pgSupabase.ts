/**
 * A stand-in for the supabase client that answers from the pglite database the way PostgREST answers the live one, so the app's REAL functions can be run
 * against the REAL database functions, constraints, policies and triggers:
 *   rpc(name, args)   the argument NAMES choose the function (unknown or missing name = PGRST202), the JSON values are cast with json_to_record to the
 *                     declared types, and the call runs as `authenticated` with the signed-in person's claims (or `anon`);
 *                     the answer has PostgREST's shape. A function returns objects when its type is composite or it has TABLE, OUT or INOUT arguments, EVEN WITH
 *                     ONE COLUMN (PostgREST's SchemaCache `rettype_is_composite`): a row each for a set, one object otherwise. Any other set is a list of bare
 *                     values, any other single answer a bare value, and void is null.
 *   from(table)       insert / upsert / update / delete / select with the filters the app uses; a column the table lacks is refused (PGRST204); values are cast
 *                     with json_populate_record; RETURNING only when `.select()` was asked for.
 * Every failed call is kept in `failures`, so a write whose error the app swallows still fails the test.
 */
import type { PGlite } from '@electric-sql/pglite'

export interface DbError { code: string; message: string; hint?: string; details?: string }
export interface Result { data: unknown; error: DbError | null; status: number; count?: number | null }
export interface Call { kind: 'rpc' | 'table' | 'storage' | 'function'; name: string; op?: string; args?: unknown; error?: DbError | null; uid: string | null; sites?: string[] }

/** The app's own lines on the stack right now, as `src/…:line`: which call site of the app made this call. */
const frames = () => [...(new Error().stack ?? '').matchAll(/\/(src\/[^\s():?]+\.tsx?)[^\s():]*:(\d+):\d+/g)].map((m) => `${m[1]}:${m[2]}`)

const q = (s: string) => `"${s.replace(/"/g, '""')}"`
const wire = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T))

function dbError(e: unknown): DbError {
  const x = e as { code?: string; message?: string; hint?: string; detail?: string }
  return { code: x.code ?? 'XX000', message: x.message ?? String(e), ...(x.hint ? { hint: x.hint } : {}), ...(x.detail ? { details: x.detail } : {}) }
}

interface Fn { args: { name: string; type: string; required: boolean }[]; set: boolean; returns: string; composite: boolean }

export class PgSupabase {
  uid: string | null = null
  build = 'contract-test'
  calls: Call[] = []
  private fns = new Map<string, Fn[]>()
  private cols = new Map<string, Set<string>>()
  private pks = new Map<string, string[]>()
  private queue: Promise<unknown> = Promise.resolve()
  /** Functions to answer as not there yet, to run the app's client-side stand-ins for them. */
  hidden = new Set<string>()

  constructor(readonly db: PGlite) {}

  signIn(uid: string | null) { this.uid = uid }
  get failures(): Call[] { return this.calls.filter((c) => c.error) }
  reset() { this.calls = [] }

  /** Run as the postgres owner (fixtures and checks), never as the signed-in person. */
  async admin<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this.locked(async () => (await this.db.query(sql, params)).rows as T[])
  }

  private locked<T>(run: () => Promise<T>): Promise<T> {
    const next = this.queue.then(run, run)
    this.queue = next.catch(() => undefined)
    return next
  }

  private async asCaller<T>(run: () => Promise<T>): Promise<T> {
    return this.locked(async () => {
      await this.db.exec('BEGIN')
      try {
        const role = this.uid ? 'authenticated' : 'anon'
        const claims = this.uid ? { sub: this.uid, role } : { role }
        await this.db.query(`select set_config('request.jwt.claims', $1, true), set_config('request.headers', $2, true)`, [
          JSON.stringify(claims),
          JSON.stringify({ 'x-client-info': `trips-web/${this.build}` }),
        ])
        await this.db.exec(`SET LOCAL ROLE ${role}; SET LOCAL search_path = public, extensions`)
        const out = await run()
        await this.db.exec('COMMIT')
        return out
      } catch (e) {
        await this.db.exec('ROLLBACK')
        throw e
      }
    })
  }

  private async signatures(name: string): Promise<Fn[]> {
    let found = this.fns.get(name)
    if (found) return found
    const rows = await this.admin<{ names: string[] | null; types: string[]; nargs: number; defaults: number; set: boolean; returns: string; typtype: string; has_out: boolean }>(
      `select p.proargnames as names, array(select format_type(t, null) from unnest(p.proargtypes) with ordinality u(t, i) order by i) as types,
              p.pronargs as nargs, p.pronargdefaults as defaults, p.proretset as set, format_type(p.prorettype, null) as returns, ty.typtype,
              coalesce(p.proargmodes::text[] && '{t,b,o}', false) as has_out
         from pg_proc p join pg_type ty on ty.oid = p.prorettype where p.pronamespace = 'public'::regnamespace and p.proname = $1`,
      [name],
    )
    found = rows.map((r) => ({
      args: r.types.map((type, i) => ({ name: r.names?.[i] ?? `$${i + 1}`, type, required: i < r.nargs - r.defaults })),
      set: r.set,
      returns: r.returns,
      composite: r.typtype === 'c' || r.has_out,
    }))
    this.fns.set(name, found)
    return found
  }

  rpc = (name: string, args?: Record<string, unknown>): Thenable => {
    const sites = frames()
    const run = async (): Promise<Result> => {
      const sent = wire(args ?? {}) as Record<string, unknown>
      const keys = Object.keys(sent)
      const fn = (await this.signatures(name)).find((f) => keys.every((k) => f.args.some((a) => a.name === k)) && f.args.every((a) => !a.required || keys.includes(a.name)))
      let error: DbError | null = null
      let data: unknown = null
      if (!fn || this.hidden.has(name)) {
        error = { code: 'PGRST202', message: `Could not find the function public.${name}(${keys.sort().join(', ')}) in the schema cache` }
      } else {
        const used = fn.args.filter((a) => keys.includes(a.name))
        const from = used.length ? `json_to_record($1::json) as a(${used.map((a) => `${q(a.name)} ${a.type}`).join(', ')})` : ''
        const call = `public.${q(name)}(${used.map((a) => `${q(a.name)} => a.${q(a.name)}`).join(', ')})`
        const params = used.length ? [JSON.stringify(sent)] : []
        try {
          data = await this.asCaller(async () => {
            if (fn.returns === 'void') { await this.db.query(`select ${call}${from ? ' from ' + from : ''}`, params); return null }
            // `select * from f()` names a lone OUT or TABLE column as declared; `f() as r` alone would hand back its bare value
            const row = fn.composite ? `(select * from ${call}) as r` : `${call} as r`
            const source = from ? `${from}, lateral ${row}` : row
            const rows = (await this.db.query(`select to_jsonb(r) as v from ${source}`, params)).rows as { v: unknown }[]
            return fn.set ? rows.map((r) => r.v) : (rows[0]?.v ?? null)
          })
        } catch (e) {
          error = dbError(e)
        }
      }
      this.calls.push({ kind: 'rpc', name, args: sent, error, uid: this.uid, sites })
      return { data, error, status: error ? 400 : 200 }
    }
    // `.single()` / `.maybeSingle()` on a set-returning function: the one row
    const only = async (): Promise<Result> => {
      const r = await run()
      return Array.isArray(r.data) ? { ...r, data: r.data[0] ?? null } : r
    }
    return new Thenable(run, only)
  }

  from = (table: string): Builder => new Builder(this, table)

  async columns(table: string): Promise<Set<string>> {
    let c = this.cols.get(table)
    if (!c) {
      c = new Set((await this.admin<{ c: string }>(`select column_name as c from information_schema.columns where table_schema='public' and table_name=$1`, [table])).map((r) => r.c))
      this.cols.set(table, c)
    }
    return c
  }

  async foreignKey(table: string, ref: string): Promise<string> {
    const rows = await this.admin<{ c: string }>(
      `select a.attname as c from pg_constraint k join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
        where k.contype = 'f' and k.conrelid = ('public.' || quote_ident($1))::regclass and k.confrelid = ('public.' || quote_ident($2))::regclass`, [table, ref])
    if (rows.length !== 1) throw new Error(`contract stand-in: cannot join ${table} to ${ref}`)
    return rows[0].c
  }

  async primaryKey(table: string): Promise<string[]> {
    let k = this.pks.get(table)
    if (!k) {
      k = (await this.admin<{ c: string }>(
        `select a.attname as c from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey) where i.indrelid = ('public.' || quote_ident($1))::regclass and i.indisprimary`,
        [table],
      )).map((r) => r.c)
      this.pks.set(table, k)
    }
    return k
  }

  runAsCaller<T>(run: () => Promise<T>) { return this.asCaller(run) }

  auth = {
    getUser: async () => ({ data: { user: this.uid ? { id: this.uid } : null }, error: null }),
    getSession: async () => ({ data: { session: this.uid ? { user: { id: this.uid }, access_token: 'contract' } : null }, error: null }),
    updateUser: async () => ({ data: {}, error: null }),
    refreshSession: async () => ({ data: { session: null }, error: null }),
    signOut: async () => ({ error: null }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
  }

  functions = {
    invoke: async (name: string, options?: { body?: unknown }) => {
      this.calls.push({ kind: 'function', name, args: options?.body, uid: this.uid })
      return { data: { ok: true, sent: 0, failed: 0 } as unknown, error: null }
    },
  }

  storage = {
    from: (bucket: string) => ({
      upload: async (path: string) => { this.calls.push({ kind: 'storage', name: bucket, op: 'upload', args: path, uid: this.uid }); return { data: { path }, error: null } },
      list: async () => ({ data: [], error: null }),
      createSignedUrls: async () => ({ data: [], error: null }),
      createSignedUrl: async () => ({ data: { signedUrl: 'https://contract.invalid/x' }, error: null }),
      getPublicUrl: (path: string) => ({ data: { publicUrl: `https://contract.invalid/${bucket}/${path}` } }),
      remove: async () => ({ data: [], error: null }),
    }),
  }

  channel = () => ({ on() { return this }, subscribe() { return this } })
  removeChannel = () => undefined
}

export class Thenable implements PromiseLike<Result> {
  constructor(private run: () => Promise<Result>, private only: () => Promise<Result> = run) {}
  then<A = Result, B = never>(ok?: ((v: Result) => A | PromiseLike<A>) | null, no?: ((r: unknown) => B | PromiseLike<B>) | null): PromiseLike<A | B> {
    return this.run().then(ok, no)
  }
  abortSignal() { return this }
  single() { return new Thenable(this.only) }
  maybeSingle() { return new Thenable(this.only) }
}

type Filter = { col: string; op: string; value: unknown; not?: boolean }

export class Builder implements PromiseLike<Result> {
  private op: 'select' | 'insert' | 'upsert' | 'update' | 'delete' = 'select'
  private rows: Record<string, unknown>[] = []
  private filters: Filter[] = []
  private ors: Filter[][] = []
  private returning: string | null = null
  private cardinality: 'many' | 'single' | 'maybe' = 'many'
  private orders: string[] = []
  private max: number | null = null
  private upsertOpts: { onConflict?: string; ignoreDuplicates?: boolean } = {}
  private wantCount = false
  private head = false

  private sites = new Set(frames())

  constructor(private client: PgSupabase, private table: string) {}
  private mark() { for (const f of frames()) this.sites.add(f) }

  select(cols = '*', opts?: { count?: string; head?: boolean }) { this.returning = cols; if (opts?.count) this.wantCount = true; if (opts?.head) this.head = true; return this }
  insert(v: unknown, opts?: { count?: string }) { this.mark(); this.op = 'insert'; this.rows = ([] as unknown[]).concat(wire(v) as unknown[]) as Record<string, unknown>[]; this.wantCount = !!opts?.count; return this }
  upsert(v: unknown, opts: { onConflict?: string; ignoreDuplicates?: boolean; count?: string } = {}) { this.mark(); this.insert(v, opts); this.op = 'upsert'; this.upsertOpts = opts; return this }
  update(v: unknown, opts?: { count?: string }) { this.mark(); this.op = 'update'; this.rows = [wire(v) as Record<string, unknown>]; this.wantCount = !!opts?.count; return this }
  delete(opts?: { count?: string }) { this.mark(); this.op = 'delete'; this.wantCount = !!opts?.count; return this }
  private f(col: string, op: string, value: unknown, not = false) { this.filters.push({ col, op, value, not }); return this }
  eq(c: string, v: unknown) { return this.f(c, 'eq', v) }
  neq(c: string, v: unknown) { return this.f(c, 'neq', v) }
  gt(c: string, v: unknown) { return this.f(c, 'gt', v) }
  gte(c: string, v: unknown) { return this.f(c, 'gte', v) }
  lt(c: string, v: unknown) { return this.f(c, 'lt', v) }
  lte(c: string, v: unknown) { return this.f(c, 'lte', v) }
  in(c: string, v: unknown[]) { return this.f(c, 'in', v) }
  is(c: string, v: unknown) { return this.f(c, 'is', v) }
  not(c: string, op: string, v: unknown) { return this.f(c, op, v, true) }
  match(o: Record<string, unknown>) { for (const [k, v] of Object.entries(o)) this.eq(k, v); return this }
  or(expr: string) {
    this.ors.push(expr.split(',').map((part) => { const [col, op, ...rest] = part.split('.'); const v = rest.join('.'); return { col, op, value: v === 'null' ? null : v } }))
    return this
  }
  order(c: string, o?: { ascending?: boolean; nullsFirst?: boolean }) { this.orders.push(`${q(c)} ${o?.ascending === false ? 'desc' : 'asc'}${o?.nullsFirst === undefined ? '' : o.nullsFirst ? ' nulls first' : ' nulls last'}`); return this }
  limit(n: number) { this.max = n; return this }
  range(a: number, b: number) { this.max = b - a + 1; return this }
  single() { this.cardinality = 'single'; return this }
  maybeSingle() { this.cardinality = 'maybe'; return this }
  abortSignal() { return this }

  private cond(f: Filter, params: unknown[]): string {
    const col = q(f.col)
    const bind = (v: unknown) => { params.push(v === null ? null : String(v)); return `$${params.length}` }
    let sql: string
    if (f.op === 'is') sql = `${col} is ${f.value === null ? 'null' : f.value === true || f.value === 'true' ? 'true' : 'false'}`
    else if (f.op === 'in') sql = (f.value as unknown[]).length ? `${col}::text in (${(f.value as unknown[]).map(bind).join(', ')})` : 'false'
    else {
      const op = ({ eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' } as Record<string, string>)[f.op]
      if (!op) throw new Error(`contract stand-in: filter ${f.op} is not supported`)
      sql = op === '=' || op === '<>' ? `${col}::text ${op} ${bind(f.value)}` : `${col} ${op} ${bind(f.value)}`
    }
    return f.not ? `not (${sql})` : sql
  }

  private where(params: unknown[]): string {
    const all = [...this.filters.map((f) => this.cond(f, params)), ...this.ors.map((g) => `(${g.map((f) => this.cond(f, params)).join(' or ')})`)]
    return all.length ? ` where ${all.join(' and ')}` : ''
  }

  private async execute(): Promise<Result> {
    const client = this.client
    const table = this.table
    let error: DbError | null = null
    let data: unknown = null
    let count: number | null = null
    const cols = await client.columns(table)
    const known = (names: string[]) => names.find((n) => !cols.has(n))
    const list = (s: string) => (s.trim() === '*' ? '*' : s.split(',').map((c) => q(c.trim())).join(', '))
    // `rel!inner(cols)` with filters on `rel.col` (how the app checks a row belongs to this trip): an EXISTS over the foreign key
    const embeds = new Map<string, string>()
    let selected = this.returning
    for (const m of (selected ?? '').matchAll(/,?\s*(\w+)!inner\([^)]*\)/g)) {
      embeds.set(m[1], await client.foreignKey(table, m[1]))
      selected = selected!.replace(m[0], '')
    }
    const embedded = this.filters.filter((f) => f.col.includes('.'))
    this.filters = this.filters.filter((f) => !f.col.includes('.'))
    const sentCols = [...new Set(this.rows.flatMap((r) => Object.keys(r)))]
    const unknown = known([...sentCols, ...this.filters.map((f) => f.col)])
    if (!cols.size) error = { code: '42P01', message: `relation "public.${table}" does not exist` }
    else if (unknown) error = { code: 'PGRST204', message: `Could not find the '${unknown}' column of '${table}' in the schema cache` }
    else if (selected && selected.includes('(')) throw new Error(`contract stand-in: embedded select on ${table} is not supported`)
    else {
      const params: unknown[] = []
      const t = `public.${q(table)}`
      let sql = ''
      const ret = selected === null ? null : list(selected)
      const joins = (params: unknown[], where: string) => {
        const extra = embedded.map((f) => {
          const [rel, col] = f.col.split('.')
          return `exists (select 1 from public.${q(rel)} r where r.id = public.${q(table)}.${q(embeds.get(rel)!)} and ${this.cond({ ...f, col }, params)})`
        })
        return extra.length ? `${where}${where ? ' and ' : ' where '}${extra.join(' and ')}` : where
      }
      if (this.op === 'select') {
        const w = this.where(params)
        sql = `select ${ret ?? '*'} from ${t}${joins(params, w)}${this.orders.length ? ' order by ' + this.orders.join(', ') : ''}${this.max ? ' limit ' + this.max : ''}`
      } else if (this.op === 'insert' || this.op === 'upsert') {
        const names = sentCols.map(q).join(', ')
        params.push(JSON.stringify(this.rows))
        sql = `insert into ${t} (${names}) select ${names} from json_populate_recordset(null::${t}, $1::json)`
        if (this.op === 'upsert') {
          const target = this.upsertOpts.onConflict ? this.upsertOpts.onConflict.split(',') : await client.primaryKey(table)
          const rest = sentCols.filter((c) => !target.includes(c))
          sql += ` on conflict (${target.map((c) => q(c.trim())).join(', ')}) ${this.upsertOpts.ignoreDuplicates || !rest.length ? 'do nothing' : 'do update set ' + rest.map((c) => `${q(c)} = excluded.${q(c)}`).join(', ')}`
        }
      } else if (this.op === 'update') {
        params.push(JSON.stringify(this.rows[0]))
        const names = sentCols.map(q)
        sql = `update ${t} set (${names.join(', ')}) = row(${names.map((n) => 's.' + n).join(', ')}) from json_populate_record(null::${t}, $1::json) s`
        // the filters name the target table's columns; qualify them so they are not ambiguous with s
        sql += this.where(params).replace(/(^| where | and | or |\(|not \()("[^"]+")/g, (_m, lead, col) => `${lead}${t}.${col}`)
      } else sql = `delete from ${t}${this.where(params)}`
      if (this.op !== 'select') {
        const returned = ret === null ? '' : ` returning ${ret === '*' ? t + '.*' : ret.split(', ').map((c) => `${t}.${c}`).join(', ')}`
        sql += returned
      }
      try {
        const wantsRows = this.op === 'select' || ret !== null
        const res = await client.runAsCaller(async () => client.db.query(wantsRows ? `with w as (${sql}) select to_jsonb(w) as v from w` : sql, params))
        const rows = (res.rows as { v: unknown }[]).map((r) => r.v)
        count = this.wantCount ? (wantsRows ? rows.length : (res.affectedRows ?? 0)) : null
        if (wantsRows && !this.head) {
          if (this.cardinality === 'many') data = rows
          else if (rows.length === 1) data = rows[0]
          else if (rows.length === 0 && this.cardinality === 'maybe') data = null
          else error = { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' }
        }
      } catch (e) {
        error = dbError(e)
      }
    }
    const where = [...this.filters, ...embedded, ...this.ors.flat()].map((f) => `${f.col}.${f.not ? 'not.' : ''}${f.op}`).sort()
    client.calls.push({ kind: 'table', name: table, op: this.op, args: { values: this.rows, where, ...(this.upsertOpts.onConflict ? { onConflict: this.upsertOpts.onConflict } : {}) }, error, uid: client.uid, sites: [...this.sites] })
    return { data, error, status: error ? 400 : 200, count }
  }

  then<A = Result, B = never>(ok?: ((v: Result) => A | PromiseLike<A>) | null, no?: ((r: unknown) => B | PromiseLike<B>) | null): PromiseLike<A | B> {
    return this.execute().catch((e: Error) => {
      this.client.calls.push({ kind: 'table', name: this.table, op: this.op, error: { code: 'STANDIN', message: e.message }, uid: this.client.uid })
      throw e
    }).then(ok, no)
  }
}
