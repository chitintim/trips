/**
 * Values shared by the production-build config and the mock backend. The Supabase origin is on the reserved `.invalid` domain:
 * it can never resolve, so a request the mock misses cannot reach any real server.
 */
export const APP_PORT = Number(process.env.E2E_PORT ?? 4173)
export const APP_URL = `http://localhost:${APP_PORT}`
export const SUPABASE_URL = 'https://trips-mock.supabase.invalid'
export const ANON_KEY = 'fake-anon-key-for-e2e'
export const STORAGE_KEY = 'sb-trips-mock-auth-token'
