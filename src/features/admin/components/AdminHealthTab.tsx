import { Badge, Card, Skeleton } from '../../../components/ui'
import { clientErrorGroups, STATUS_WORDS, type HealthCheck, type HealthStatus } from '../lib/health'
import { useAdminHealth } from '../lib/useAdminHealth'

const BADGE: Record<HealthStatus, 'success' | 'warning' | 'error'> = { green: 'success', amber: 'warning', red: 'error' }
const BAR: Record<HealthStatus, string> = { green: 'bg-green-500', amber: 'bg-amber-500', red: 'bg-red-500' }

function ErrorList({ check }: { check: HealthCheck }) {
  const groups = clientErrorGroups(check)
  if (groups.length === 0) return null
  return (
    <ul className="mt-3 space-y-1 text-sm">
      {groups.map((g) => (
        <li key={g.message} className="flex flex-wrap items-baseline gap-x-2 border-t border-[var(--border-subtle)] pt-1">
          <span className="tabular-nums font-medium text-[var(--text-primary)]">{g.count}×</span>
          <span className="break-words text-[var(--text-secondary)]">{g.message}</span>
          {g.versions.length > 0 && <span className="text-xs text-[var(--text-tertiary)]">version {g.versions.join(', ')}</span>}
        </li>
      ))}
    </ul>
  )
}

/** The scheduler's own names for the jobs; the reminder job's still says "daily" although it has run every hour since the reminder engine. */
const JOB_WORDS: Record<string, string> = { 'auto-chase-daily': 'Reminders (every hour)' }

function SchedulerLines({ check }: { check: HealthCheck }) {
  const list = check.details.scheduler
  if (!Array.isArray(list) || list.length === 0) return null
  return (
    <ul className="mt-3 space-y-1 text-xs text-[var(--text-secondary)]">
      {list.map((j, i) => {
        const r = (j && typeof j === 'object' ? j : {}) as Record<string, unknown>
        return (
          <li key={String(r.job ?? i)}>
            Scheduler job {JOB_WORDS[String(r.job)] ?? String(r.job ?? '')}: {r.status ? String(r.status) : 'has not run yet'}
          </li>
        )
      })}
    </ul>
  )
}

function AiLine({ check }: { check: HealthCheck }) {
  if (check.key !== 'ai_spend') return null
  const calls = Number(check.details.calls_30d)
  return (
    <p className="mt-2 text-xs text-[var(--text-secondary)]">
      {Number.isFinite(calls) ? `${calls} call${calls === 1 ? '' : 's'} recorded in the last 30 days.` : ''}
    </p>
  )
}

function HealthCard({ check }: { check: HealthCheck }) {
  return (
    <Card className="relative overflow-hidden" data-testid={`health-${check.key}`} data-status={check.status}>
      <span aria-hidden className={`absolute inset-y-0 left-0 w-1 ${BAR[check.status]}`} />
      <div className="flex items-start justify-between gap-3 pl-2">
        <h3 className="text-base font-semibold text-[var(--text-primary)]">{check.title}</h3>
        <Badge variant={BADGE[check.status]} size="sm" dot>
          {STATUS_WORDS[check.status]}
        </Badge>
      </div>
      <div className="pl-2">
        <p className="mt-1 text-sm text-[var(--text-primary)]">{check.summary}</p>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          <span className="font-medium">What to do: </span>
          {check.todo}
        </p>
        <AiLine check={check} />
        {check.key === 'client_errors' && <ErrorList check={check} />}
        {check.key === 'daily_run' && <SchedulerLines check={check} />}
      </div>
    </Card>
  )
}

/**
 * Dashboard -> "Health" tab. Rendered only for site admins (the Dashboard only shows admin tabs when users.role === 'admin';
 * the RPC enforces it too). One call, eight cards, each with a colour, a plain summary and a "what to do" line.
 */
export function AdminHealthTab() {
  const { data, isLoading, isError, refetch, isFetching } = useAdminHealth(true)

  if (isLoading) return <Skeleton variant="card" height={160} />
  if (isError || !data) {
    return (
      <div className="space-y-2 text-sm text-[var(--text-secondary)]">
        <p>Couldn't load the health report. The database may need its latest update before this tab works.</p>
        <button type="button" className="text-accent-600 underline" onClick={() => refetch()}>
          Try again
        </button>
      </div>
    )
  }

  return (
    <div className="space-y-4" data-testid="admin-health">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-[var(--text-secondary)]">
          {data.overall === 'green' ? 'Everything looks healthy.' : data.overall === 'amber' ? 'A few things are worth a look.' : 'Something needs you.'}
        </p>
        <button type="button" className="text-sm text-accent-600 underline disabled:opacity-50" onClick={() => refetch()} disabled={isFetching}>
          {isFetching ? 'Checking…' : 'Check again'}
        </button>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {data.checks.map((c) => (
          <HealthCard key={c.key} check={c} />
        ))}
      </div>
    </div>
  )
}

/** The tab's label with a coloured dot when anything is not green. Shares the tab's query, so it costs nothing extra. */
export function AdminHealthTabLabel() {
  const { data } = useAdminHealth(true)
  const status = data?.overall
  return (
    <span className="inline-flex items-center gap-1.5">
      🩺 Health
      {status && status !== 'green' && (
        <span
          role="img"
          aria-label={status === 'red' ? 'Needs attention' : 'Worth a look'}
          className={`inline-block h-2 w-2 rounded-full ${status === 'red' ? 'bg-red-500' : 'bg-amber-500'}`}
        />
      )}
    </span>
  )
}
