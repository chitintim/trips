import { useCallback, useEffect, useRef, useState } from 'react'

export type UnsubscribeAction = 'check' | 'stop' | 'resume'

export type UnsubscribeState =
  | { kind: 'loading' }
  | { kind: 'confirm' | 'stopped' | 'resumed'; scope: 'all' | 'trip' | 'personal'; tripName: string | null; busy: boolean; split?: boolean; stillComes?: string }
  | { kind: 'invalid' }
  | { kind: 'unavailable' }
  /** `retry` is the call that failed, so "Try again" repeats it and nothing else. */
  | { kind: 'error'; retry: UnsubscribeAction }

/** POST only, with the token in the body: it never appears in an address. No sign-in: the token is the credential. */
export function buildUnsubscribeRequest(token: string, action: UnsubscribeAction): RequestInit {
  return {
    method: 'POST',
    headers: { apikey: import.meta.env.VITE_SUPABASE_ANON_KEY as string, 'Content-Type': 'application/json' },
    body: JSON.stringify({ t: token, action }),
    referrerPolicy: 'no-referrer',
  }
}

export function stateFromAnswer(status: number, body: unknown, action: UnsubscribeAction): UnsubscribeState {
  const b = body as { ok?: unknown; state?: unknown; scope?: unknown; tripName?: unknown; split?: unknown; stillComes?: unknown } | null
  if (status === 200 && b?.ok === true && (b.state === 'confirm' || b.state === 'stopped' || b.state === 'resumed')) {
    const scope = b.scope === 'trip' || b.scope === 'personal' ? b.scope : 'all'
    // `split`: the server has a switch of its own for money and places, so stopping reminders leaves those coming.
    return { kind: b.state, scope, tripName: typeof b.tripName === 'string' ? b.tripName : null, busy: false, ...(b.split === true ? { split: true } : {}), ...(typeof b.stillComes === 'string' && b.stillComes ? { stillComes: b.stillComes } : {}) }
  }
  if (status === 400 || status === 405) return { kind: 'invalid' }
  if (status === 503 && b?.state === 'unavailable') return { kind: 'unavailable' }
  return { kind: 'error', retry: action }
}

/**
 * Talks to the public `email-unsubscribe` function. Opening the page only ever sends `check`, which changes nothing (mail scanners open links);
 * `stop` and `resume` are sent from a button press.
 */
export function useUnsubscribe(token: string | null) {
  const [state, setState] = useState<UnsubscribeState>(token ? { kind: 'loading' } : { kind: 'invalid' })
  const busy = useRef(false)

  const send = useCallback(
    async (action: UnsubscribeAction) => {
      if (!token || (busy.current && action !== 'check')) return
      busy.current = true
      setState((s) => (s.kind === 'confirm' || s.kind === 'stopped' || s.kind === 'resumed' ? { ...s, busy: true } : { kind: 'loading' }))
      try {
        const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL as string}/functions/v1/email-unsubscribe`, buildUnsubscribeRequest(token, action))
        const body: unknown = await res.json().catch(() => null)
        setState(stateFromAnswer(res.status, body, action))
      } catch {
        setState({ kind: 'error', retry: action })
      } finally {
        busy.current = false
      }
    },
    [token],
  )

  useEffect(() => {
    void send('check')
  }, [send])

  return { state, send }
}
