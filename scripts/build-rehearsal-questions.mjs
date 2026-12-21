// Builds supabase/rehearsal/20261222110000_questions_one_scope_rule_rehearsal.sql from the migration + supabase/rehearsal/rehearsal_questions_scope.template.sql (W3-A).
// The migration is embedded VERBATIM; the md5s are those of the three function bodies in the baseline dump (what live has today).
//   node scripts/build-rehearsal-questions.mjs
// (A separate file on purpose: scripts/build-rehearsal.mjs is a shared file; the coordinator may fold this into it.)
import fs from 'node:fs'
import crypto from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rel = p => path.join(root, p)
const md5 = t => crypto.createHash('md5').update(t, 'utf8').digest('hex')
const baseline = fs.readFileSync(rel('supabase/baseline/20261221000000_baseline_functions.sql'), 'utf8')
function body(src, name) {
  const start = src.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`)
  if (start < 0) throw new Error(`${name} not found`)
  const open = src.indexOf('AS $function$', start) + 'AS $function$'.length
  return src.slice(open, src.indexOf('$function$;', open))
}
const mig = fs.readFileSync(rel('supabase/migrations/20261222110000_questions_one_scope_rule.sql'), 'utf8')
if (/\$rh\$|\$f\$/.test(mig)) throw new Error('the migration uses a dollar-quote tag the rehearsal needs')
let tpl = fs.readFileSync(rel('supabase/rehearsal/rehearsal_questions_scope.template.sql'), 'utf8')
const tags = { '@@TALLY_MD5@@': md5(body(baseline, 'question_vote_tally')), '@@AUTO_MD5@@': md5(body(baseline, 'auto_decide_question')), '@@DECIDE_MD5@@': md5(body(baseline, 'decide_question')) }
for (const [k, v] of Object.entries(tags)) { if (!tpl.includes(k)) throw new Error(`template lacks ${k}`); tpl = tpl.split(k).join(v) }
if (!tpl.includes('@@MIGRATION@@')) throw new Error('template lacks @@MIGRATION@@')
const out = rel('supabase/rehearsal/20261222110000_questions_one_scope_rule_rehearsal.sql')
fs.writeFileSync(out, tpl.replace('@@MIGRATION@@', () => mig.trimEnd()))
console.log(JSON.stringify({ out: path.relative(root, out), bytes: fs.statSync(out).size, ...tags }))
