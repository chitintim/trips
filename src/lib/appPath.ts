/**
 * The one place that knows where the app is served from.
 *
 * `import.meta.env.BASE_URL` comes from the build (VITE_BASE, default "/" for trips.fontem.ai). Every address the
 * app builds for itself (a redirect, a cache key, a link in a copied message) goes through `appPath`, so moving the
 * site to another base path is a build setting and never a code change. Router links and `navigate()` are already
 * relative to the router's basename (App.tsx), so they keep using plain "/something".
 */

/** Always ends with "/" ("/" or "/trips/"). */
export function normaliseBase(base: string): string {
  return base.endsWith('/') ? base : `${base}/`
}

/** `appPathFor('/trips/', 'login')` -> `/trips/login`. A leading slash on the path is ignored. */
export function appPathFor(base: string, path: string): string {
  return normaliseBase(base) + path.replace(/^\//, '')
}

export const APP_BASE = normaliseBase(import.meta.env.BASE_URL)

/** A path inside the app, as an absolute address on this site: `appPath('login')` -> `/login` on the live site. */
export function appPath(path: string): string {
  return appPathFor(APP_BASE, path)
}
