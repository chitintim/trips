import { APP_BASE, appPath } from './appPath'

/**
 * Registers the hand-rolled share-target service worker (see
 * public/sw.js) — best-effort, non-blocking, and silently a no-op on
 * browsers/contexts without SW support (iOS Safari when not installed,
 * older browsers, etc). This is the ONLY thing the SW is for; see
 * public/sw.js's header comment for why POST share_target requires one on
 * static hosting.
 */
export function registerShareTargetSw(): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
  // Copied from `public/` at build time, so the path is always `${base}sw.js`. The base comes from the build
  // (VITE_BASE, "/" on trips.fontem.ai) through appPath, like every other address the app builds.
  navigator.serviceWorker.register(appPath('sw.js'), { scope: APP_BASE, updateViaCache: 'none' }).catch(() => {
    // Share-target is a progressive enhancement; a failed registration
    // (unsupported browser, blocked by privacy settings, etc.) shouldn't
    // surface as an error anywhere in the app.
  })
}
