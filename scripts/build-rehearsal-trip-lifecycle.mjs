// Builds supabase/rehearsal/20261223110000_trip_lifecycle_rehearsal.sql from the migration + supabase/rehearsal/rehearsal_trip_lifecycle.template.sql (the migration is embedded VERBATIM).
//   node scripts/build-rehearsal-trip-lifecycle.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rel = p => path.join(root, p)
const mig = fs.readFileSync(rel('supabase/migrations/20261223110000_trip_lifecycle.sql'), 'utf8')
if (mig.includes('$rh$') || mig.includes('$f$')) throw new Error('the migration uses a dollar-quote tag the rehearsal needs ($rh$ / $f$)')
if (/^\s*(COMMIT|ROLLBACK|BEGIN)\b\s*;/im.test(mig.replace(/\$\$[\s\S]*?\$\$/g, ''))) throw new Error('the migration contains transaction control; the rehearsal must own the transaction')
const tpl = fs.readFileSync(rel('supabase/rehearsal/rehearsal_trip_lifecycle.template.sql'), 'utf8')
if (!tpl.includes('@@MIGRATION@@')) throw new Error('rehearsal_trip_lifecycle.template.sql lacks @@MIGRATION@@')
const out = 'supabase/rehearsal/20261223110000_trip_lifecycle_rehearsal.sql'
const text = tpl.replace('@@MIGRATION@@', () => mig.trimEnd())
fs.writeFileSync(rel(out), text)
console.log(JSON.stringify({ out, bytes: text.length }))
