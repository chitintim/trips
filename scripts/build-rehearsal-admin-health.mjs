// Builds the rollback-only rehearsal for the admin health migration (W2-F):
//   20261222100000_admin_health.sql + supabase/rehearsal/rehearsal_admin_health.template.sql -> supabase/rehearsal/20261222100000_admin_health_rehearsal.sql
// The migration is embedded verbatim. Re-run after ANY edit of the migration or the template:  node scripts/build-rehearsal-admin-health.mjs
// (scripts/build-rehearsal.mjs is a shared file; one line there calling this script would register it, see the W2-F report.)
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rel = p => path.join(root, p)
const mig = fs.readFileSync(rel('supabase/migrations/20261222100000_admin_health.sql'), 'utf8')
const tpl = fs.readFileSync(rel('supabase/rehearsal/rehearsal_admin_health.template.sql'), 'utf8')
if (mig.includes('$rh$') || mig.includes('$f$')) throw new Error('the migration uses a dollar-quote tag the rehearsal needs ($rh$ / $f$)')
if (/^\s*(COMMIT|ROLLBACK|BEGIN)\b/im.test(mig.replace(/\$\$[\s\S]*?\$\$/g, '').replace(/\$q\$[\s\S]*?\$q\$/g, ''))) throw new Error('the migration contains transaction control; the rehearsal must own the transaction')
if (!tpl.includes('@@MIGRATION@@')) throw new Error('the template lacks @@MIGRATION@@')
const text = tpl.replace('@@MIGRATION@@', () => mig.trimEnd())
const out = 'supabase/rehearsal/20261222100000_admin_health_rehearsal.sql'
fs.writeFileSync(rel(out), text)
console.log(JSON.stringify({ out, bytes: text.length }))
