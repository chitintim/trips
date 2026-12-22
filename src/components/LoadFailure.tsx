import { Button, Card, EmptyState, Icon, type IconName } from './ui'
import { classifyLoadFailure } from '../lib/errors/friendlyError'

interface LoadFailureProps {
  /** What the load threw, or null/undefined when it answered with no data at all. */
  error?: unknown
  /** Runs the same load again. Offered only for failures that may pass on their own (offline, slow, our side). */
  onRetry?: () => void
  onBack?: () => void
  backLabel?: string
}

const ICON: Record<string, IconName> = { not_found: 'search', no_access: 'lock', offline: 'offline', server: 'warning', session: 'key' }

/**
 * Why a page could not be shown, in its own words: not found, no access, offline or slow, or trouble on our side. Each says what to do next;
 * Retry appears only where trying again can help. Replaces the single "doesn't exist or you don't have access" card for every failure.
 */
export function LoadFailure({ error, onRetry, onBack, backLabel = 'Back to your trips' }: LoadFailureProps) {
  const view = classifyLoadFailure(error ?? null)
  return (
    <main className="min-h-screen bg-[var(--surface-page)] flex items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <Card.Content>
          <EmptyState
            icon={<Icon name={ICON[view.kind] ?? 'warning'} />}
            title={view.title}
            description={view.description}
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                {view.canRetry && onRetry && (
                  <Button variant="primary" onClick={onRetry}>
                    Try again
                  </Button>
                )}
                {onBack && (
                  <Button variant={view.canRetry && onRetry ? 'secondary' : 'primary'} onClick={onBack}>
                    {backLabel}
                  </Button>
                )}
              </div>
            }
          />
        </Card.Content>
      </Card>
    </main>
  )
}
