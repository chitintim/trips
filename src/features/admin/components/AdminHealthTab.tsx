import { Badge, Banner, Button, Card, Icon, Skeleton } from '../../../components/ui'
import { MetaText } from '../../../components/ui/MetaText'
import { problemCount, clientErrorGroups, STATUS_WORDS, type HealthCheck, type HealthStatus } from '../lib/health'
import { loadView } from '../../../lib/queries/loadView'
import { useAdminHealth } from '../lib/useAdminHealth'

const BADGE: Record<HealthStatus, 'success' | 'warning' | 'error'> = { green: 'success', amber: 'warning', red: 'error' }

function ErrorList({ check }: { check: HealthCheck }) {
  const groups = clientErrorGroups(check)
  if (groups.length === 0) return null
  return (
    <ul className="mt-3 space-y-1 text-meta">
      {groups.map((g) => (
        <li key={g.message} className="flex flex-wrap items-baseline gap-x-2 border-t border-[var(--border-subtle)] pt-1">
          <span className="tabular-nums font-medium text-[var(--text-primary)]">{g.count}×</span>
          <span className="min-w-0 wrap-anywhere text-[var(--text-secondary)]">{g.message}</span>
          {g.versions.length > 0 && <span className="text-meta text-[var(--text-muted)]">version {g.versions.join(', ')}</span>}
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
    <ul className="mt-3 space-y-1 text-meta text-[var(--text-secondary)]">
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
    <p className="mt-2 text-meta text-[var(--text-secondary)]">
      {Number.isFinite(calls) ? `${calls} call${calls === 1 ? '' : 's'} recorded in the last 30 days.` : ''}
    </p>
  )
}

function HealthCard({ check }: { check: HealthCheck }) {
  return (
    <Card data-testid={`health-${check.key}`} data-status={check.status}>
      {/* The badge goes under the title when the two do not fit side by side. */}
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <h2 className="min-w-[min(100%,7em)] flex-1 break-words text-body font-semibold text-[var(--text-primary)]">{check.title}</h2>
        <Badge variant={BADGE[check.status]} size="sm">
          {STATUS_WORDS[check.status]}
        </Badge>
      </div>
      <div>
        <p className="mt-1 break-words text-body text-[var(--text-primary)]">{check.summary}</p>
        <p className="mt-1 break-words text-body text-[var(--text-secondary)]">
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
  const health = useAdminHealth(true)
  const { data, refetch, isFetching } = health
  const view = loadView(health)

  if (view === 'loading') return <Skeleton variant="card" height={160} />
  if (view === 'failed' || !data) {
    return (
      <Banner
        tone="danger"
        action={
          <Button type="button" variant="secondary" size="sm" onClick={() => refetch()}>
            Try again
          </Button>
        }
      >
        Couldn't load the health report. The database may need its latest update before this tab works.
      </Banner>
    )
  }

  return (
    <div className="space-y-4" data-testid="admin-health">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 text-body text-[var(--text-secondary)]">
          {data.overall === 'green' ? 'Everything looks healthy.' : data.overall === 'amber' ? (problemCount(data) === 1 ? 'One thing is worth a look.' : 'A few things are worth a look.') : 'Something needs you.'}
        </p>
        <Button type="button" variant="quiet" size="sm" onClick={() => refetch()} disabled={isFetching}>
          {isFetching ? 'Checking…' : 'Check again'}
        </Button>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {data.checks.map((c) => (
          <HealthCard key={c.key} check={c} />
        ))}
      </div>
    </div>
  )
}

/** The tab's label, saying how many checks are not green when any is not. Shares the tab's query, so it costs nothing extra. */
export function AdminHealthTabLabel() {
  const { data } = useAdminHealth(true)
  const status = data?.overall
  const toCheck = data?.checks.filter((c) => c.status !== 'green').length ?? 0
  return (
    <span className="inline-flex items-center gap-2">
      <span className="contents max-md:hidden">
        <Icon name="health" size={20} />
      </span>
      {status && status !== 'green' && toCheck > 0 ? (
        // Where room is short the count goes under the word, so the tabs keep to their lines.
        <span className={`max-w-[min(5.5em,calc(100vw-4rem))] whitespace-normal text-meta font-semibold max-lg:-my-1 max-lg:leading-4 lg:max-w-none ${status === 'red' ? 'text-[var(--text-danger)]' : 'text-[var(--text-warn)]'}`}>
          <MetaText parts={['Health', `${toCheck} to check`]} />
        </span>
      ) : (
        'Health'
      )}
    </span>
  )
}
