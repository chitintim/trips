// Builds the rehearsals of 20261230130100, …130200 and …130300 from each migration (embedded VERBATIM) and its template.
// Stand-alone; re-run after ANY edit of a migration or a template:  node scripts/build-rehearsal-question-followups.mjs   (re-running writes the same bytes)
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rel = p => path.join(root, p)

for (const [migration, template] of [
  ['20261230130100_dashboard_live_answers', 'rehearsal_dashboard_live_answers'],
  ['20261230130200_dashboard_creator_column', 'rehearsal_dashboard_creator_column'],
  ['20261230130300_decide_tied_counts_answers', 'rehearsal_decide_tied'],
]) {
  const mig = fs.readFileSync(rel(`supabase/migrations/${migration}.sql`), 'utf8')
  if (mig.includes('$rh$')) throw new Error(`${migration} uses a dollar-quote tag the rehearsal needs ($rh$)`)
  if (/^\s*(COMMIT|ROLLBACK|BEGIN)\b;/im.test(mig)) throw new Error(`${migration} contains transaction control; the rehearsal must own the transaction`)
  const tpl = fs.readFileSync(rel(`supabase/rehearsal/${template}.template.sql`), 'utf8')
  if (!tpl.includes('@@MIGRATION@@')) throw new Error(`${template}.template.sql lacks @@MIGRATION@@`)
  const out = `supabase/rehearsal/${migration}_rehearsal.sql`
  fs.writeFileSync(rel(out), tpl.replace('@@MIGRATION@@', () => mig.trimEnd()))
  console.log(out)
}
