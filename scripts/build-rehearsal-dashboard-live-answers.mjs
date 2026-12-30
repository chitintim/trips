// Builds supabase/rehearsal/20261230130100_dashboard_live_answers_rehearsal.sql from the migration + rehearsal_dashboard_live_answers.template.sql (the migration is embedded VERBATIM).
// Stand-alone; re-run after ANY edit of the migration or the template:  node scripts/build-rehearsal-dashboard-live-answers.mjs   (re-running writes the same bytes)
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rel = p => path.join(root, p)

const mig = fs.readFileSync(rel('supabase/migrations/20261230130100_dashboard_live_answers.sql'), 'utf8')
if (mig.includes('$rh$')) throw new Error('the migration uses a dollar-quote tag the rehearsal needs ($rh$)')
if (/^\s*(COMMIT|ROLLBACK|BEGIN)\b;/im.test(mig)) throw new Error('the migration contains transaction control; the rehearsal must own the transaction')
const tpl = fs.readFileSync(rel('supabase/rehearsal/rehearsal_dashboard_live_answers.template.sql'), 'utf8')
if (!tpl.includes('@@MIGRATION@@')) throw new Error('rehearsal_dashboard_live_answers.template.sql lacks @@MIGRATION@@')
const text = tpl.replace('@@MIGRATION@@', () => mig.trimEnd())
fs.writeFileSync(rel('supabase/rehearsal/20261230130100_dashboard_live_answers_rehearsal.sql'), text)
console.log(JSON.stringify({ out: 'supabase/rehearsal/20261230130100_dashboard_live_answers_rehearsal.sql', bytes: text.length }))
