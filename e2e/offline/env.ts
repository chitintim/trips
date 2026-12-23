/** Ports and builds of the offline pass. Nothing here is a real host: the "Supabase" the builds talk to is a small server on localhost. */
export const APP_PORT = Number(process.env.E2E_PORT ?? 4650)
export const API_PORT = APP_PORT + 100
export const APP_URL = `http://localhost:${APP_PORT}`
export const API_URL = `http://localhost:${API_PORT}`
/** supabase-js names the stored sign-in after the first label of the host. */
export const STORAGE_KEY = 'sb-localhost-auth-token'
export const BUILDS = 'test-results/offline-builds'
export const buildDir = (name: 'first' | 'second') => `${BUILDS}/${name}`
