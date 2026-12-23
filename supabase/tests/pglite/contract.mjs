// The contract suite of `npm run test:db`: the app's real payload builders against the real database functions (supabase/tests/contract).
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { ROOT } from '../lib/base.mjs'

const r = spawnSync(process.execPath, [path.join(ROOT, 'node_modules/vitest/vitest.mjs'), 'run', '--config', 'supabase/tests/contract/vitest.config.ts'], { cwd: ROOT, stdio: 'inherit' })
process.exit(r.status ?? 1)
