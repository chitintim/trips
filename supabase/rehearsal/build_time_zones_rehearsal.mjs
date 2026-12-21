// Builds supabase/rehearsal/20261221110000_time_zones_rehearsal.sql from the migration + rehearsal_time_zones.template.sql (the migration is embedded VERBATIM, so the rehearsal can never drift).
// Re-run after ANY edit of the migration or the template:  node supabase/rehearsal/build_time_zones_rehearsal.mjs
// Same method and the same guards as scripts/build-rehearsal.mjs (which this package does not own); fold the block in there when convenient.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const mig = fs.readFileSync(path.join(root, 'supabase/migrations/20261221110000_time_zones.sql'), 'utf8')
if (mig.includes('$rh$') || mig.includes('$f$')) throw new Error('the migration uses a dollar-quote tag the rehearsal needs ($rh$ / $f$)')
if (/^\s*(COMMIT|ROLLBACK|BEGIN)\b/im.test(mig.replace(/\$\$[\s\S]*?\$\$/g, ''))) throw new Error('the migration contains transaction control; the rehearsal must own the transaction')
const tpl = fs.readFileSync(path.join(root, 'supabase/rehearsal/rehearsal_time_zones.template.sql'), 'utf8')
if (!tpl.includes('@@MIGRATION@@')) throw new Error('rehearsal_time_zones.template.sql lacks @@MIGRATION@@')
const out = 'supabase/rehearsal/20261221110000_time_zones_rehearsal.sql'
const text = tpl.replace('@@MIGRATION@@', () => mig.trimEnd())
fs.writeFileSync(path.join(root, out), text)
console.log(JSON.stringify({ out, bytes: text.length }))
