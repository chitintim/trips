import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button, Card, Skeleton } from '../../components/ui'
import { APP_BASE } from '../../lib/appPath'
import { PublicShell } from '../auth/PublicShell'
import { PLAIN_LINK } from '../auth/linkStyles'
import { applyNoReferrer, safeSessionStorage } from '../payments/paymentTokenStore'
import { captureUnsubscribeToken } from './unsubscribeToken'
import { EMAIL_WORDS } from '../account/lib/emailWords'
import { useUnsubscribe, type UnsubscribeState } from './useUnsubscribe'

/** What is still sent once reminders alone are stopped. */
const STILL_SENT = 'Still sent: somebody paid you, a receipt to fill in, a place offered to you. Sign-in emails always come.'

function words(state: UnsubscribeState): { title: string; detail?: string } {
  if (state.kind === 'confirm' || state.kind === 'stopped' || state.kind === 'resumed') {
    const about = state.scope === 'trip' ? ` about ${state.tripName ?? 'this trip'}` : ''
    // Which emails the link is about. With one switch on the server, "everything" is exactly that.
    const what = state.scope === 'personal' ? 'emails about your money and your place' : state.scope === 'all' && !state.split ? 'emails from Trips' : 'reminder emails'
    if (state.kind === 'stopped') return { title: `Done. No more ${what}${about}.` }
    if (state.kind === 'resumed') return { title: `${what[0].toUpperCase()}${what.slice(1)}${about} are on again.` }
    if (state.scope === 'trip') return { title: `Stop reminder emails about ${state.tripName ?? 'this trip'}?` }
    if (state.scope === 'personal') return { title: `Stop ${what}?`, detail: EMAIL_WORDS.personalOff }
    return { title: `Stop all ${what}?`, detail: state.split ? STILL_SENT : EMAIL_WORDS.allDetail }
  }
  switch (state.kind) {
    case 'invalid':
      return { title: 'This link is not valid.', detail: 'It may have been copied incompletely. You can turn emails off in your profile instead.' }
    case 'unavailable':
      return { title: 'This page is not switched on yet.', detail: 'Please turn emails off in your profile.' }
    case 'error':
      return { title: "Couldn't save that. Try again." }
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
    <PublicShell centred>
      <Card>
        <Card.Content className="space-y-4 text-center">
          {state.kind === 'loading' ? (
            <>
              <p className="sr-only" role="status">Loading</p>
              <Skeleton variant="text" lines={2} />
              <Skeleton variant="card" height={48} />
            </>
          ) : (
            <>
              <h1 className="break-words text-heading text-[var(--text-primary)]" role={state.kind === 'error' ? 'alert' : 'status'}>{title}</h1>
              {detail && <p className="text-body text-[var(--text-secondary)]">{detail}</p>}
              {state.kind === 'confirm' && (
                <Button fullWidth onClick={() => void send('stop')} isLoading={state.busy}>Stop these emails</Button>
              )}
              {state.kind === 'stopped' && (
                <Button fullWidth variant="secondary" onClick={() => void send('resume')} isLoading={state.busy}>Turn them back on</Button>
              )}
              {state.kind === 'error' && (
                <Button fullWidth variant="secondary" onClick={() => void send(state.retry)}>Try again</Button>
              )}
              <Link to="/" className={PLAIN_LINK}>Open Trips</Link>
            </>
          )}
        </Card.Content>
      </Card>
    </PublicShell>
  )
}
