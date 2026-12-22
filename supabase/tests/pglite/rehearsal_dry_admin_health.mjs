// Dry run of the admin health rehearsal (20261222100000_admin_health_rehearsal.sql) on pglite.
// It reuses rehearsal_dry.mjs unchanged: that file's text is read, the live-shaped stubs the harness does not have (client_errors, fx_rates, chat_actions, the waitlist column)
// are added just before the test trip is created, and the result is run from .generated/. REH_PRE (the AI budget migration) is set here.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const here = path.dirname(fileURLToPath(import.meta.url))
const gen = path.join(here, '.generated')
fs.mkdirSync(gen, { recursive: true })
let text = fs.readFileSync(path.join(here, 'rehearsal_dry.mjs'), 'utf8')
const stubs = `
await db.exec(\`
  CREATE TABLE IF NOT EXISTS client_errors (id uuid DEFAULT gen_random_uuid() PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(), message text NOT NULL, stack text, context text, url text, user_id uuid, user_agent text, app_version text);
  CREATE TABLE IF NOT EXISTS fx_rates (id uuid DEFAULT gen_random_uuid() PRIMARY KEY, rate_date date NOT NULL, from_currency text NOT NULL, to_currency text NOT NULL, rate numeric NOT NULL, source text DEFAULT 'frankfurter', fetched_at timestamptz DEFAULT now());
  CREATE TABLE IF NOT EXISTS chat_actions (id uuid DEFAULT gen_random_uuid() PRIMARY KEY, trip_id uuid, user_id uuid, status text NOT NULL DEFAULT 'proposed', started_at timestamptz);
  ALTER TABLE trip_participants ADD COLUMN IF NOT EXISTS waitlist_offer_expires_at timestamptz;\`)
`
if (!text.includes('const TT = ')) throw new Error('rehearsal_dry.mjs changed: cannot add the stubs')
text = text.replace('const TT = ', () => stubs + 'const TT = ').replaceAll("'../lib/", "'../../lib/")
process.env.REH_FILE = '20261222100000_admin_health_rehearsal.sql'
process.env.REH_PRE = '20261221100000_ai_budget.sql'
const out = path.join(gen, 'rehearsal_dry_admin_health.mjs')
fs.writeFileSync(out, text)
const r = spawnSync(process.execPath, [out], { stdio: 'inherit', env: process.env })
process.exit(r.status ?? 1)
