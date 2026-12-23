/** Two real builds of the app, so that a deploy can be acted out. */
import { execSync } from 'node:child_process'
import process from 'node:process'
import { API_URL, buildDir } from './env'

export default function build() {
  for (const name of ['first', 'second'] as const) {
    execSync(`npx vite build --outDir ${buildDir(name)} --emptyOutDir`, {
      stdio: ['ignore', 'ignore', 'pipe'],
      env: { ...process.env, VITE_BASE: '/', VITE_SUPABASE_URL: API_URL, VITE_SUPABASE_ANON_KEY: 'fake-anon-key-for-e2e', VITE_APP_BUILD: name },
    })
  }
}
