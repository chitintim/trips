import { readStoredUser } from './storedSession'

/**
 * When an expired token cannot be renewed, supabase-js sends the request with the anon key instead. Row security then answers "nothing", as a
 * success: a signed-in person's trip would read as empty, replace what is on screen, and even delete the saved copy. While a sign-in is stored,
 * such a request is a failed one, the same as no connection.
 */
export function guardAnonymousRequests(anonKey: string, next: typeof fetch): typeof fetch {
  return (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (/\/(rest|storage|functions)\/v1\//.test(url)) {
      const headers = new Headers(init?.headers ?? (typeof input === 'object' && 'headers' in input ? input.headers : undefined))
      if (headers.get('Authorization') === `Bearer ${anonKey}` && readStoredUser()) return Promise.reject(new TypeError('Failed to fetch')) // copy-ok: the browser's own words for no connection, never shown
    }
    return next(input, init)
  }
}
