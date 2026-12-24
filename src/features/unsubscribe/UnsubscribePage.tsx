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

/** What is still sent once reminders alone are stopped, for a server that does not say (`stillComes`). */
const STILL_SENT = 'Still sent: somebody says they sent you money, a receipt to fill in, a place offered to you. Sign-in emails always come.'
/** The server's `stillComes` when the link leaves nothing but these. */
const ONLY_SIGN_IN = 'Sign-in emails always come.'

type Words = { title: string; warning?: string; detail?: string; /** The button that says yes: the question again. */ stop?: string }

/**
 * The server's `stillComes` is always right about what a link leaves coming (an old link stops everything, a reminder link does not), so it is what the page
 * says, and when it leaves nothing but sign-in emails the title says all of them.
 */
function words(state: UnsubscribeState): Words {
  if (state.kind === 'confirm' || state.kind === 'stopped' || state.kind === 'resumed') {
    const about = state.scope === 'trip' ? ` about ${state.tripName ?? 'this trip'}` : ''
    // Which emails the link is about. With one switch on the server, "everything" is exactly that.
    const what = state.scope === 'personal' ? 'emails about your money and your place' : state.scope === 'all' && !state.split ? 'emails from Trips' : 'reminder emails'
    if (state.kind === 'resumed') return { title: `${what[0].toUpperCase()}${what.slice(1)}${about} are on again.` }
    const everything = state.stillComes === ONLY_SIGN_IN
    if (state.kind === 'stopped') return { title: everything ? 'Done. No more emails from Trips.' : `Done. No more ${what}${about}.`, detail: state.stillComes }
    const warning = state.scope === 'personal' ? EMAIL_WORDS.personalOff : undefined
    if (everything) return { title: 'Stop all emails from Trips?', warning, detail: state.stillComes, stop: 'Stop all emails' }
    if (state.scope === 'trip') return { title: `Stop reminder emails about ${state.tripName ?? 'this trip'}?`, detail: state.stillComes, stop: `Stop reminders about ${state.tripName ?? 'this trip'}` }
    if (state.scope === 'personal') return { title: `Stop ${what}?`, warning, detail: state.stillComes, stop: 'Stop emails about my money and place' }
    return { title: `Stop all ${what}?`, detail: state.stillComes ?? (state.split ? STILL_SENT : EMAIL_WORDS.allDetail), stop: state.split ? 'Stop reminder emails' : 'Stop all emails' }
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
  const { title, warning, detail, stop } = words(state)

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
              {warning && <p className="text-body text-[var(--text-secondary)]">{warning}</p>}
              {detail && <p className="text-body text-[var(--text-secondary)]">{detail}</p>}
              {state.kind === 'confirm' && (
                <Button fullWidth onClick={() => void send('stop')} isLoading={state.busy}>{stop}</Button>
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
