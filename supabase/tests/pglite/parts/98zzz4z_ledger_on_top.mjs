// Ledger v2 (20261221130000, D) is the last wave-1 migration on live. Its own part uses a separate database, so apply it here on top of B, C, H and E, before the
// later migrations below: its guard block must still pass and its grants must close its own functions.
{
  // D (ledger v2) runs last in the live order. Its own part uses a separate database, so apply it here on top of B, C, H and E: its guard block must still pass and its grants must close its own functions.
  { let m = null
    try { await jwt(null); await db.exec(fs.readFileSync(M + '20261221130000_ledger_v2.sql', 'utf8')) } catch (e) { m = e.message }
    ok('combined: the ledger migration applies on top of the API surface, AI budget, time zone and save-expense migrations', m === null, m?.slice(0, 400)) }
}
