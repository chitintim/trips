/**
 * The token of a "stop these emails" link (/unsubscribe#t=<token>). It arrives in the address FRAGMENT, which is never sent to a server. The page
 * reads it once, keeps it for this tab (so a refresh still works) and takes it out of the address bar, like the payment confirmation page.
 */
export const UNSUBSCRIBE_TOKEN_KEY = 'unsubscribe-token'

type Store = Pick<Storage, 'getItem' | 'setItem'>

export function captureUnsubscribeToken(hash: string, store: Store | null): { token: string | null; fromUrl: boolean } {
  const fromUrl = new URLSearchParams(hash.replace(/^#/, '')).get('t')
  if (fromUrl) {
    try { store?.setItem(UNSUBSCRIBE_TOKEN_KEY, fromUrl) } catch { /* the in-memory token still works */ }
    return { token: fromUrl, fromUrl: true }
  }
  try {
    return { token: store?.getItem(UNSUBSCRIBE_TOKEN_KEY) || null, fromUrl: false }
  } catch {
    return { token: null, fromUrl: false }
  }
}
