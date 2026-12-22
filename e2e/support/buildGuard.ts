import { execSync } from 'node:child_process'
import fs from 'node:fs'
import { APP_BIND, APP_PORT } from './env'

/**
 * Stops a run that would test another checkout's build. The server on the port must hand out exactly this folder's dist/version.json
 * (it carries the time of the build, so no other build matches), and its build id must be the checked-out commit.
 */
export default async function buildGuard() {
  const served = await (await fetch(`http://${APP_BIND}:${APP_PORT}/version.json`, { cache: 'no-store' })).text()
  const local = fs.readFileSync('dist/version.json', 'utf8')
  const fromEnv = (process.env.VITE_APP_BUILD || process.env.GITHUB_SHA || '').trim().slice(0, 12)
  const head = fromEnv || execSync('git rev-parse --short=12 HEAD').toString().trim()
  if (served !== local || (JSON.parse(served) as { build: string }).build !== head) {
    throw new Error(`Port ${APP_PORT} serves ${served.trim()}, not this checkout's build of ${head}. Set E2E_PORT to a free port.`)
  }
}
