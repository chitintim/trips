import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button, Card, Skeleton } from '../../components/ui'
import { APP_BASE } from '../../lib/appPath'
import { applyNoReferrer, safeSessionStorage } from '../payments/paymentTokenStore'
import { captureUnsubscribeToken } from './unsubscribeToken'
import { useUnsubscribe, type UnsubscribeState } from './useUnsubscribe'

function words(state: UnsubscribeState): { title: string; detail?: string } {
  switch (state.kind) {
    case 'confirm':
      return state.scope === 'all'
        ? { title: 'Stop all reminder emails?', detail: 'You will get no more reminder emails from any trip.' }
        : { title: `Stop reminder emails about ${state.tripName ?? 'this trip'}?` }
    case 'stopped':
      return { title: `Done. No more reminder emails${state.scope === 'trip' ? ` about ${state.tripName ?? 'this trip'}` : ''}.` }
    case 'resumed':
      return { title: `Reminder emails${state.scope === 'trip' ? ` about ${state.tripName ?? 'this trip'}` : ''} are on again.` }
    case 'invalid':
      return { title: 'This link is not valid.', detail: 'It may have been copied incompletely. You can turn reminder emails off in your profile instead.' }
    case 'unavailable':
      return { title: 'This page is not switched on yet.', detail: 'Please turn reminder emails off in your profile.' }
    case 'error':
      return { title: 'We could not save that. Please try again.' }
    case 'loading':
      return { title: '' }
  }
}

/**
 * PUBLIC page behind "stop these emails" in reminder emails (/unsubscribe#t=<token>). Works signed out. Opening it changes nothing: only the
 * buttons do.
 */
export function UnsubscribePage() {
  const [{ token, fromUrl }] = useState(() => captureUnsubscribeToken(window.location.hash, safeSessionStorage()))
  useEffect(() => {
    if (fromUrl) window.history.replaceState(window.history.state, '', `${APP_BASE.replace(/\/$/, '')}/unsubscribe`)
  }, [fromUrl])
  useEffect(() => applyNoReferrer(document), [])
  const { state, send } = useUnsubscribe(token)
  const { title, detail } = words(state)

  return (
    <main className="min-h-screen bg-[var(--surface-page)] flex items-center justify-center p-4">
      <Card className="max-w-md w-full">
        <Card.Content className="py-8 space-y-4 text-center">
          {state.kind === 'loading' ? (
            <>
              <p className="sr-only" role="status">Loading</p>
              <Skeleton variant="text" lines={2} />
              <Skeleton variant="card" height={44} />
            </>
          ) : (
            <>
              <h1 className="text-lg font-semibold text-[var(--text-primary)]" role={state.kind === 'error' ? 'alert' : 'status'}>{title}</h1>
              {detail && <p className="text-sm text-[var(--text-secondary)]">{detail}</p>}
              {state.kind === 'confirm' && (
                <Button fullWidth onClick={() => void send('stop')} isLoading={state.busy}>Stop these emails</Button>
              )}
              {state.kind === 'stopped' && (
                <Button fullWidth variant="secondary" onClick={() => void send('resume')} isLoading={state.busy}>Turn them back on</Button>
              )}
              {state.kind === 'error' && (
                <Button fullWidth variant="secondary" onClick={() => void send(state.retry)}>Try again</Button>
              )}
              <Link to="/" className="inline-block text-sm text-[var(--text-secondary)] underline">Open Tim's Trip Planner</Link>
            </>
          )}
        </Card.Content>
      </Card>
    </main>
  )
}
