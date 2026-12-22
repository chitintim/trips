import { Component, ErrorInfo, ReactNode, useEffect, useState } from 'react'
import { Button, Card, EmptyState } from './ui'
import { ErrorState } from './ui/illustrations'
import { reportError } from '../lib/reportError'
import { friendlyError } from '../lib/errors/friendlyError'
import { isSiteReachable } from '../lib/chunkRecovery'
import { hasUnsavedChanges } from '../lib/unfinishedWork'

export interface ErrorBoundaryProps {
  /**
   * Content to protect. On error, this subtree is unmounted and replaced
   * by the fallback until the user retries.
   */
  children: ReactNode

  /**
   * Label shown in the fallback message, e.g. "Expenses" so the message
   * reads "Something went wrong loading Expenses." Defaults to "this tab".
   */
  label?: string

  /**
   * Optional extra local handler, called alongside the automatic
   * reportError('error-boundary', ...) telemetry in componentDidCatch
   * below -- e.g. if a tab wants to also reset some local state. Every
   * caught error is reported regardless of whether this is passed.
   */
  onError?: (error: Error, info: ErrorInfo) => void

  /** Puts the fallback somewhere it can be seen: a lazily loaded SHEET shows it inside a sheet, not at the foot of the page behind it. */
  frame?: (fallback: ReactNode) => ReactNode

  /** When this changes (the address, say), a shown fallback is cleared, so Back leads out of it. */
  resetKey?: string
}

interface ErrorBoundaryState {
  error: Error | null
}

// Browsers word "the dynamically-imported chunk isn't there" differently --
// Chrome/Vite: "Failed to fetch dynamically imported module"; Firefox:
// "error loading dynamically imported module"; Safari: "Importing a module
// script failed". All three show up when GitHub Pages' atomic dist/
// replacement (see .github/workflows/deploy.yml) has retired a hashed chunk
// a still-open tab is asking for -- the SPA 404 fallback answers with HTML
// instead of JS. That's not "something went wrong", it's "reload to update".
const CHUNK_LOAD_ERROR_PATTERNS = [
  /failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /importing a module script failed/i,
]

function isChunkLoadError(error: Error): boolean {
  return CHUNK_LOAD_ERROR_PATTERNS.some((pattern) => pattern.test(error.message))
}

/**
 * A screen's code could not be fetched: either a new version was deployed (reload) or there is no connection (say so, and reload only once the
 * server answers again; reloading offline would replace the app with the browser's own offline page).
 */
function ChunkErrorCard() {
  const [offline, setOffline] = useState(() => !navigator.onLine)

  useEffect(() => {
    let cancelled = false
    void isSiteReachable().then((ok) => { if (!cancelled) setOffline(!ok) })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    if (!offline) return
    const back = () => { void isSiteReachable().then((ok) => { if (ok && !hasUnsavedChanges()) window.location.reload() }) }
    window.addEventListener('online', back)
    return () => window.removeEventListener('online', back)
  }, [offline])

  const retry = async () => {
    if (await isSiteReachable()) window.location.reload()
    else setOffline(true)
  }

  return (
    <Card className="max-w-lg mx-auto">
      <Card.Content className="py-10">
        <EmptyState
          icon={<ErrorState className="w-24 h-24 text-danger-500" />}
          title={offline ? "You're offline" : "A new version of Trips was deployed"}
          description={offline ? "This screen hasn't been downloaded yet. It will load when you're back online." : 'Reload the page to pick up the update.'}
          action={
            <Button variant="primary" onClick={() => void retry()}>
              {offline ? 'Try again' : 'Reload'}
            </Button>
          }
        />
      </Card.Content>
    </Card>
  )
}

/**
 * Per-tab error boundary (per UPGRADE_MASTER_PLAN §4/§16: "error boundaries
 * per tab"). Wrap each TripDetail tab's content independently so a bug in,
 * say, the Expenses tab doesn't take down navigation, the header, or
 * other tabs — the user sees a friendly fallback with a retry button that
 * remounts just that subtree.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('ErrorBoundary caught an error:', error, info)
    reportError(error, 'error-boundary')
    this.props.onError?.(error, info)
  }

  componentDidUpdate(prev: ErrorBoundaryProps) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null })
  }

  handleRetry = () => {
    this.setState({ error: null })
  }

  render() {
    if (this.state.error) return this.props.frame ? this.props.frame(this.fallback(this.state.error)) : this.fallback(this.state.error)
    return this.props.children
  }

  private fallback(error: Error) {
    if (isChunkLoadError(error)) return <ChunkErrorCard />

    // A screen that crashed shows plain words and two ways out. The raw error is NOT shown: it was reported above (componentDidCatch) with
    // its stack, which is where it is read. A data error that reached the boundary (a failed load thrown during render) gets its own wording.
    const label = this.props.label || 'this part'
    const friendly = friendlyError(error)
    const description =
      friendly.kind === 'unknown'
        ? 'Try again. If it keeps happening, reload the page. Nothing you saved has been lost.'
        : friendly.message
    return (
      <Card className="max-w-lg mx-auto">
        <Card.Content className="py-10">
          <EmptyState
            icon={<ErrorState className="w-24 h-24 text-danger-500" />}
            title={`Couldn't show ${label}`}
            description={description}
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button variant="primary" onClick={this.handleRetry}>
                  Try again
                </Button>
                <Button variant="secondary" onClick={() => window.location.reload()}>
                  Reload
                </Button>
              </div>
            }
          />
        </Card.Content>
      </Card>
    )
  }
}
