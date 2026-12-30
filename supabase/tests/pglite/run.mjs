// Runs a pglite suite: node supabase/tests/pglite/run.mjs <suite|all>
//   phase2   : parts/*.mjs concatenated into ONE module (the checks share variables), executed in a child node process (so a crash in one suite is reported, not hidden)
//   phase1   : phase1.mjs (receipts v2, the migration 20261124090000)
//   rehearsal / rehearsal4: rehearsal_dry.mjs (dry-runs the generated phase-2 / phase-4 rehearsal files; REH_FILE=<name> picks one)
//   rehearsalaibudget / rehearsaltimezones / rehearsalsaveexpense / rehearsalledger: the four wave-1 rehearsals, each run on top of the wave-1 migrations that go in before it on live
//     (apply order B api surface, C ai budget, H time zones, E save expense, D ledger: REH_PRE names the ones applied first). The api surface (B) rehearsal needs the live-shape stub, so
//     its dry run is inside the phase2 suite (parts/98zz_api_surface.mjs), together with the rollback file.
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const gen = path.join(here, '.generated')
fs.mkdirSync(gen, { recursive: true })

function buildPhase2() {
  const parts = fs.readdirSync(path.join(here, 'parts')).filter(f => f.endsWith('.mjs')).sort()
  const text = parts.map(f => `// ===== parts/${f} =====\n` + fs.readFileSync(path.join(here, 'parts', f), 'utf8')).join('\n')
  const out = path.join(gen, 'phase2.mjs')
  fs.writeFileSync(out, text)
  return out
}

const suites = {
  phase2: () => buildPhase2(),
  phase1: () => path.join(here, 'phase1.mjs'),
  rehearsal: () => path.join(here, 'rehearsal_dry.mjs'),
  rehearsalchat: () => { process.env.REH_FILE = '20261129090000_trip_chat_rehearsal.sql'; return path.join(here, 'rehearsal_dry.mjs') },
  rehearsalsettings: () => { process.env.REH_FILE = '20261130090000_chat_settings_rehearsal.sql'; return path.join(here, 'rehearsal_dry.mjs') },
  rehearsalowntravel: () => { process.env.REH_FILE = '20261201090000_own_travel_rehearsal.sql'; return path.join(here, 'rehearsal_dry.mjs') },
  rehearsalaibudget: () => { process.env.REH_FILE = '20261221100000_ai_budget_rehearsal.sql'; return path.join(here, 'rehearsal_dry.mjs') },
  rehearsaltimezones: () => { process.env.REH_FILE = '20261221110000_time_zones_rehearsal.sql'; process.env.REH_PRE = '20261221100000_ai_budget.sql'; return path.join(here, 'rehearsal_dry.mjs') },
  rehearsalsaveexpense: () => { process.env.REH_PRE = '20261221100000_ai_budget.sql,20261221110000_time_zones.sql'; return path.join(here, 'rehearsal_dry_save_expense.mjs') },
  rehearsalledger: () => { process.env.REH_FILE = '20261221130000_ledger_v2_rehearsal.sql'; process.env.REH_PRE = '20261221100000_ai_budget.sql,20261221110000_time_zones.sql,20261221120000_save_expense.sql'; return path.join(here, 'rehearsal_dry.mjs') },
  rehearsaldashboard: () => path.join(here, 'rehearsal_dry_dashboard.mjs'),   // W3-D: my_dashboard() (its own harness: stubs for the planning tables, on top of the time zone migration)
  // second release (20261222…). The atomic creates, questions, plan apply and people rehearsals are dry-run inside the phase2 suite, on the shared database after their predecessors.
  rehearsaladminhealth: () => path.join(here, 'rehearsal_dry_admin_health.mjs'),
  rehearsalreminders: () => { process.env.REH_FILE = '20261222150000_reminders_rehearsal.sql'; process.env.REH_PRE = '20261221100000_ai_budget.sql,20261221110000_time_zones.sql,20261221120000_save_expense.sql'; return path.join(here, 'rehearsal_dry.mjs') },
  rehearsalmoneyux: () => path.join(here, 'rehearsal_dry_money_ux.mjs'),
  userslockdown: () => path.join(here, 'users_lockdown.mjs'),   // the LAST step of the fourth batch: its pre-flight, rehearsal, probes and rollback
  contract: () => path.join(here, 'contract.mjs'),   // the app's real payload builders against the real functions (vitest; supabase/tests/contract)
  selfconfirm: () => path.join(here, 'self_confirm.mjs'),   // nobody confirms their own payment: each of the three guards, apart from phase2's part
  oldsite: () => path.join(here, 'old_site.mjs'),   // the live site's own contract suite, pinned by commit, on this checkout's migrations (four states)
  livethird: () => path.join(here, 'live_third.mjs'),   // third release on a live-shaped database: every rehearsal from 20261221 on, the write probe, rollbacks
  creatorrule: () => path.join(here, 'creator_rule.mjs'),   // review 182: having made a trip grants nothing: 20261230090000 alone on live's state, the table, the sweep
  rollbackorder: () => path.join(here, 'rollback_order.mjs'),   // review 184: round 4's rollbacks in order, out of order (they refuse), the 120000 pre-flight, the count before 130000
  contacthotfix: () => path.join(here, 'contact_hotfix.mjs'),   // 20261223147000 on the database exactly as live has it: the attack before and after, rehearsal, rollback
  publichotfix: () => path.join(here, 'public_hotfix.mjs'),   // 20261223148000 on live's database: public trips and the invite code lock, before and after, rehearsal, rollback
  publichotfixlater: () => { process.env.PUBLIC_HOTFIX_LATER = '1'; return path.join(here, 'public_hotfix.mjs') },   // the same attacks after EVERY later migration; the rollback refuses there
  rehearsal4: () => { process.env.REH_FILE = '20261128090000_freeze_and_claims_rehearsal.sql'; return path.join(here, 'rehearsal_dry.mjs') },
}
const want = process.argv[2] ?? 'all'
const names = want === 'all' ? Object.keys(suites) : [want]
let bad = 0
for (const n of names) {
  if (!suites[n]) { console.error('unknown suite', n); process.exit(2) }
  console.log(`\n=== ${n} ===`)
  delete process.env.REH_FILE; delete process.env.REH_PRE; delete process.env.PUBLIC_HOTFIX_LATER   // each suite sets its own; none inherits the previous one's
  const r = spawnSync(process.execPath, [suites[n]()], { stdio: 'inherit', env: process.env })
  if (r.status !== 0) { bad++; console.log(`=== ${n}: FAILED (exit ${r.status}) ===`) }
}
process.exit(bad ? 1 : 0)
