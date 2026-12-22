/**
 * Values shared by the production-build config and the mock backend. The Supabase origin is on the reserved `.invalid` domain:
 * it can never resolve, so a request the mock misses cannot reach any real server.
 */
// Each checkout gets its own default port: two worktrees testing at once must not meet on one server and test each other's build.
export const APP_PORT = Number(process.env.E2E_PORT ?? 4200 + checksum(process.cwd()) % 700)
export const APP_URL = `http://localhost:${APP_PORT}`
/**
 * The address the preview server listens on, said outright to both ends: `vite preview --host` and every Node client of it (the readiness check, flakyHost).
 * Left to the name "localhost", the two can pick different address families (in CI's container the server took ::1 and the helper dialled 127.0.0.1).
 * The browser keeps APP_URL: it tries both families, and the app's origin stays http://localhost.
 */
export const APP_BIND = '127.0.0.1'
export const SUPABASE_URL = 'https://trips-mock.supabase.invalid'
export const ANON_KEY = 'fake-anon-key-for-e2e'
export const STORAGE_KEY = 'sb-trips-mock-auth-token'

function checksum(text: string): number {
  return [...text].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 1_000_003, 7)
}
