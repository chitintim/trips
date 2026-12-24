import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Banner, Button, Card, Row, Skeleton, TickCircle } from '../../components/ui'
import { formatMoney } from '../../lib/money/format'
import { applyNoReferrer, safeSessionStorage } from '../payments/paymentTokenStore'
import { COPY, screenOf, shareLabel, type PageState, type ReceiptView } from './receiptClaimState'
import { captureToken, cleanReceiptPath, forgetHint } from './receiptTokenStore'
import { formatDeadlineDay, replyByLine } from './receiptFormat'
import { SharingRule } from './SharingRule'
import { OfflineBanner } from '../../components/layout/OfflineBanner'
import { useDocumentTitle } from '../../hooks/useDocumentTitle'
import { useReceiptClaim } from './useReceiptClaim'

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-screen bg-[var(--surface-page)]">
      <div className="mx-auto max-w-md space-y-4 px-4 py-6">{children}</div>
    </main>
  )
}

const LINK_CLASS = 'inline-flex min-h-11 items-center text-body font-semibold text-[var(--text-action)] underline'

function OpenApp({ receipt }: { receipt: ReceiptView | null }) {
  return receipt ? (
    <Link
      to={`/${receipt.tripId}?open=claim:${receipt.expenseId}`} // copy-ok: a route, not words
      className={LINK_CLASS}
    >
      {COPY.openApp}
    </Link>
  ) : (
    <Link to="/" className={LINK_CLASS}>
      {COPY.openAppGeneric}
    </Link>
  )
}

/** What the page does when a person taps. Nothing here runs on load. */
export interface ReceiptActions {
  reload: () => void
  changeHint: () => void
  done: () => void
  notThere: () => void
  undo: () => void
  toggle: (lineItemId: string, on: boolean) => void
}

/**
 * PUBLIC page behind the personal link in the "tell us what you had" email (/receipt#t=<token>, or the older ?t=<token>).
 * The token is the credential, so no sign-in is needed. Opening the page changes nothing: only the buttons do,
 * and `a=done` / `a=not_there` in the link merely pre-selects which button is shown first.
 */
export function ReceiptClaimPage() {
  const [{ token, hint, fromUrl }] = useState(() => captureToken(window.location.search, safeSessionStorage(), window.location.hash))
  useEffect(() => {
    if (fromUrl) window.history.replaceState(window.history.state, '', cleanReceiptPath(import.meta.env.BASE_URL))
  }, [fromUrl])
  useEffect(() => applyNoReferrer(document), [])
  const { state, ...actions } = useReceiptClaim(token, hint, () => forgetHint(safeSessionStorage()))
  useDocumentTitle(state.kind === 'ready' ? `${state.receipt.title} – ${state.receipt.tripName}` : null)
  return (
    <>
      <OfflineBanner />
      <ReceiptClaimView state={state} api={actions} />
    </>
  )
}

// one-primary: "That's everything" and "I wasn't there" (pre-selected) are two different states of the page
/** The page for a given state (pure of I/O, so it can be rendered in tests). */
export function ReceiptClaimView({ state, api }: { state: PageState; api: ReceiptActions }) {
  if (state.kind === 'loading') {
    return (
      <Shell>
        <p className="sr-only" role="status">
          {COPY.loading}
        </p>
        <Skeleton variant="list" lines={4} />
      </Shell>
    )
  }

  if (state.kind === 'dead' || state.kind === 'unavailable') {
    const text = state.kind === 'unavailable' ? COPY.unavailable : state.reason === 'no_token' ? COPY.noToken : COPY[state.reason]
    return (
      <Shell>
        <h1 className="text-heading text-[var(--text-primary)]" role="status">
          {text}
        </h1>
        <OpenApp receipt={null} />
      </Shell>
    )
  }

  if (state.kind === 'rate_limited' || state.kind === 'error') {
    return (
      <Shell>
        <h1 className="text-heading text-[var(--text-primary)]" role="alert">
          {state.kind === 'rate_limited' ? COPY.rateLimited : COPY.error}
        </h1>
        {state.kind === 'error' && (
          <Button variant="secondary" onClick={api.reload}>
            Try again
          </Button>
        )}
      </Shell>
    )
  }

  const { receipt: r, posting, notice } = state
  const busy = posting !== null
  const money = (n: number) => formatMoney(n, r.currency, { mode: 'exact' })
  const screen = screenOf(r)
  const share = money(r.myTotal)
  const showItems = r.onReceipt && screen !== 'not_there'
  const editable = screen === 'open' || screen === 'done'
  const canSayNotThere = !r.meIsPayer
  // The payer is done by definition when they send the receipt: no "That's everything" for them.
  const canSayDone = !r.meIsPayer

  return (
    <Shell>
      <div className="space-y-1">
        <p className="text-meta font-semibold text-[var(--text-secondary)]">{COPY.forLine(r.meFirstName)}</p>
        <p className="break-words text-meta text-[var(--text-muted)]">{r.tripName}</p>
        <h1 className="break-words text-heading text-[var(--text-primary)]">{COPY.headline(r.payerFirstName, r.title)}</h1>
      </div>

      {notice && <Banner role="alert">{notice}</Banner>}

      {screen === 'archived' && <Banner tone="warn" role="status">{COPY.archivedLine(share)}</Banner>}
      {screen === 'frozen' && <Banner role="status">{COPY.frozenLine(share)}</Banner>}
      {screen === 'closed' && (
        <Banner role="status" title={COPY.closedLine(share)}>
          {r.closedAt && <p>{COPY.closedOn(formatDeadlineDay(r.closedAt))}</p>}
          {r.myLeftoverTotal > 0 && <p>{COPY.leftoverNote(money(r.myLeftoverTotal))}</p>}
        </Banner>
      )}
      {screen === 'read_only' && (
        <Banner role="status">
          {COPY.readOnly} {COPY.total}: {share}
        </Banner>
      )}
      {screen === 'not_there' && <Banner role="status">{COPY.notThereThanks(r.payerFirstName)}</Banner>}
      {screen === 'done' && (
        <Banner tone="success" role="status">
          {COPY.doneThanks(share)}
        </Banner>
      )}

      {editable && r.deadline && (
        screen === 'open' && canSayDone ? (
          <SharingRule deadline={r.deadline} tripZone={r.tripZone} />
        ) : (
          <p className="text-body font-semibold text-[var(--text-primary)]">{replyByLine(r.deadline, undefined, r.tripZone)}</p>
        )
      )}

      {showItems && (
        <section className="space-y-4" aria-label="Your items">
          {r.myItems.length > 0 ? (
            <div className="space-y-2">
              <p className="text-body text-[var(--text-secondary)]">{editable && !r.meIsPayer ? COPY.putDown(r.payerFirstName) : COPY.ownItems}</p>
              <Card noPadding>
                {r.myItems.map((it) => (
                  <Row
                    key={it.lineItemId}
                    title={it.name}
                    meta={shareLabel(it) || undefined}
                    trailing={money(it.myAmount)}
                    action={
                      editable && it.canToggle ? (
                        <Button variant="quiet" size="sm" disabled={busy} onClick={() => api.toggle(it.lineItemId, false)} aria-label={`${COPY.notYours}: ${it.name}`}>
                          {COPY.notYours}
                        </Button>
                      ) : undefined
                    }
                  />
                ))}
                <p className="flex items-baseline justify-between gap-3 border-t border-[var(--border-subtle)] px-4 py-3 text-body font-semibold text-[var(--text-primary)]">
                  <span>{COPY.total}</span>
                  <span className="tabular-nums">{share}</span>
                </p>
              </Card>
            </div>
          ) : (
            screen === 'open' && <p className="text-body text-[var(--text-secondary)]">{COPY.nothingYet}</p>
          )}

          {editable && r.availableItems.length > 0 && (
            <div className="space-y-2">
              <p className="text-body text-[var(--text-secondary)]">{COPY.tickPrompt}</p>
              <Card noPadding>
                {r.availableItems.map((it) => (
                  <Row
                    key={it.lineItemId}
                    control={<TickCircle checked={false} disabled={busy} label={it.name} onChange={() => api.toggle(it.lineItemId, true)} />}
                    title={it.name}
                    meta={it.others.length > 0 ? `with ${it.others.join(', ')}` : undefined}
                    trailing={money(it.total)}
                  />
                ))}
              </Card>
            </div>
          )}
        </section>
      )}

      {screen === 'open' && (
        <div className="space-y-2">
          {state.hint === 'not_there' && canSayNotThere ? (
            <>
              <Button fullWidth size="lg" onClick={api.notThere} disabled={busy} isLoading={posting === 'not_there'}>
                {COPY.notThere}
              </Button>
              <Button variant="quiet" fullWidth onClick={api.changeHint} disabled={busy}>
                {COPY.notNow}
              </Button>
            </>
          ) : (
            <>
              {canSayDone && (
                <Button fullWidth size="lg" onClick={api.done} disabled={busy} isLoading={posting === 'done'}>
                  {COPY.done}
                </Button>
              )}
              {canSayNotThere && (
                <Button fullWidth variant="secondary" onClick={api.notThere} disabled={busy} isLoading={posting === 'not_there'}>
                  {COPY.notThere}
                </Button>
              )}
            </>
          )}
        </div>
      )}

      {(screen === 'done' || screen === 'not_there') && !r.meIsPayer && (
        <Button variant="secondary" onClick={api.undo} disabled={busy} isLoading={posting === 'undo_done'}>
          {COPY.undo}
        </Button>
      )}

      <OpenApp receipt={r} />
    </Shell>
  )
}
