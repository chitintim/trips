// A PGlite-shaped wrapper (exec / query / close) over ONE node-postgres connection, so the same bootstrap and suites run against a real Postgres.
// Session settings (set_config(..., false)) and SET ROLE persist because it is a single connection. For concurrency tests open several adapters.
import pg from 'pg'

// int8 (count(*), sum of ints) as a number, as PGlite gives it; node-postgres alone gives a string and '0' is not 0
const types = { getTypeParser: (oid, format) => (oid === 20 && format !== 'binary' ? Number : pg.types.getTypeParser(oid, format)) }

export async function pgAdapter(url) {
  const client = new pg.Client({ connectionString: url, types })
  await client.connect()
  // results in PGlite's shape: exec gives one result per statement, and both count changed rows as affectedRows
  const shape = r => ({ rows: r.rows ?? [], rowCount: r.rowCount, affectedRows: r.command === 'SELECT' ? 0 : r.rowCount ?? 0, fields: r.fields })
  return {
    client,
    async exec(sql) { const r = await client.query(sql); return [r].flat().map(shape) },   // simple protocol: several statements allowed
    async query(sql, params) { return shape(await client.query(sql, params)) },
    async close() { await client.end() },
  }
}
