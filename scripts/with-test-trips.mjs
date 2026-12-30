#!/usr/bin/env node
// Prints a file (a rehearsal, a probe, a check) with the two made-up test trip ids replaced by the real ones, ready to paste into the SQL editor.
// The real ids are never written in this public repository: they are read from the environment.
//
//   TEST_TRIP_ID=<planning test trip> FINISHED_TRIP_ID=<finished test trip> node scripts/with-test-trips.mjs supabase/rehearsal/<file>.sql
//
// The output goes to the terminal (pipe it to the clipboard); do not save it inside the repository.
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

export const PLACEHOLDERS = {
  TEST_TRIP_ID: '7e577e57-0000-4000-8000-000000000001', // planning; the owner only
  FINISHED_TRIP_ID: '7e577e57-0000-4000-8000-000000000002', // finished; the owner and one test participant
}

export function fill(text, env) {
  let out = text
  for (const [name, placeholder] of Object.entries(PLACEHOLDERS)) {
    if (!out.includes(placeholder)) continue
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(env[name] ?? '')) throw new Error(`set ${name} to the id of that trip`)
    out = out.replaceAll(placeholder, env[name])
  }
  return out
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (!process.argv[2]) throw new Error('give the file to fill in')
    process.stdout.write(fill(fs.readFileSync(process.argv[2], 'utf8'), process.env))
  } catch (e) {
    console.error(e.message)
    process.exit(2)
  }
}
