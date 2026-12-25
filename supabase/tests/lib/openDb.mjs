// Opens the database the suites run on: TEST_PG_URL -> a REAL Postgres (CI) through node-postgres; otherwise an in-memory PGlite.
// Every call is a NEW, EMPTY database in both modes: some suite parts bootstrap one of their own beside the shared one, and on a real Postgres the second
// bootstrap in the same database stops at 'schema "auth" already exists'. Real databases are named after the one in TEST_PG_URL (<name>_d1, _d2, ...).
// Several connections to ONE database (the concurrency scripts) use pgAdapter directly, not this.
import { PGlite } from '@electric-sql/pglite'
import { pgAdapter } from './pgAdapter.mjs'

let opened = 0
export async function openDb() {
  if (!process.env.TEST_PG_URL) return new PGlite()
  const url = new URL(process.env.TEST_PG_URL)
  const name = `${url.pathname.slice(1) || 'postgres'}_d${++opened}`
  const root = await pgAdapter(url.href)
  await root.exec(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)
  await root.exec(`CREATE DATABASE "${name}"`)
  await root.close()
  url.pathname = '/' + name
  return pgAdapter(url.href)
}
