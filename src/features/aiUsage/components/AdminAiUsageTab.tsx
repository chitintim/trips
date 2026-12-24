import { Banner, Button, Card, DataList, Skeleton, type DataColumn } from '../../../components/ui'
import { useAiUsage } from '../lib/useAiUsage'
import { cacheShare, formatUsd, groupByDay, groupByFunction, totalsOf, type ActionRow } from '../lib/usageSummary'
import { loadView } from '../../../lib/queries/loadView'

const num = (v: number) => v.toLocaleString('en-GB')
type Totals = ReturnType<typeof totalsOf>

const TOTAL_COLUMNS: DataColumn<Totals>[] = [
  { key: 'calls', header: 'Calls', cell: (r) => num(r.calls), numeric: true },
  { key: 'input', header: 'Input', cell: (r) => num(r.input_tokens), numeric: true },
  { key: 'output', header: 'Output', cell: (r) => num(r.output_tokens), numeric: true },
  { key: 'cacheRead', header: 'Cache read', cell: (r) => num(r.cache_read_tokens), numeric: true },
  { key: 'cacheWrite', header: 'Cache write', cell: (r) => num(r.cache_write_tokens), numeric: true },
  { key: 'cost', header: 'Est. cost', cell: (r) => formatUsd(r.cost_usd), numeric: true },
]

type FunctionRow = ReturnType<typeof groupByFunction>[number]
type DayRow = ReturnType<typeof groupByDay>[number]

const FUNCTION_COLUMNS: DataColumn<FunctionRow>[] = [
  {
    key: 'function',
    header: 'Function and model',
    phone: 'title',
    cell: (r) => (
      <span className="wrap-anywhere">
        {r.function_name}
        <span className="block text-meta font-normal text-[var(--text-muted)]">{r.model}</span>
      </span>
    ),
  },
  ...(TOTAL_COLUMNS as DataColumn<FunctionRow>[]),
]

const DAY_COLUMNS: DataColumn<DayRow>[] = [{ key: 'day', header: 'Day', phone: 'title', cell: (r) => r.day }, ...(TOTAL_COLUMNS as DataColumn<DayRow>[])]

const ACTION_COLUMNS: DataColumn<ActionRow>[] = [
  { key: 'kind', header: 'Kind', phone: 'title', cell: (a) => <span className="wrap-anywhere">{a.kind}</span> },
  ...(['proposed', 'started', 'done', 'failed', 'dismissed', 'expired', 'edited'] as const).map(
    (k): DataColumn<ActionRow> => ({ key: k, header: k[0].toUpperCase() + k.slice(1), cell: (a) => num(a[k]), numeric: true }),
  ),
]

const heading = 'mb-2 text-body font-semibold text-[var(--text-primary)]'

/**
 * Dashboard -> "AI usage" tab. Rendered only for site admins (the Dashboard
 * only shows admin tabs when users.role === 'admin'; the RPC enforces it too).
 */
export function AdminAiUsageTab() {
  const summary = useAiUsage(true)
  const { data, refetch } = summary
  const view = loadView(summary)

  if (view === 'loading') return <Skeleton variant="card" height={160} />
  if (view === 'failed') {
    return (
      <Banner tone="danger" action={<Button type="button" variant="secondary" size="sm" onClick={() => refetch()}>Try again</Button>}>
        Couldn't load usage.
      </Banner>
    )
  }
  if (!data || data.status === 'unavailable') {
    return <p className="text-body text-[var(--text-secondary)]">Usage isn't available yet.</p>
  }

  const { usage, actions, days } = data.summary
  const totals = totalsOf(usage)
  const byFn = groupByFunction(usage)
  const byDay = groupByDay(usage)

  return (
    <div className="space-y-6">
      <Card>
        <h2 className="text-body font-semibold text-[var(--text-primary)]">AI usage, last {days} days</h2>
        <p className="mt-1 text-body text-[var(--text-secondary)]">
          {num(totals.calls)} calls, {num(totals.input_tokens)} in / {num(totals.output_tokens)} out tokens, cache read{' '}
          {num(totals.cache_read_tokens)} / write {num(totals.cache_write_tokens)} ({Math.round(cacheShare(totals) * 100)}% from cache),
          estimated {formatUsd(totals.cost_usd)}.
        </p>
      </Card>

      <section>
        <h3 className={heading}>By function</h3>
        <DataList label="AI usage by function" columns={FUNCTION_COLUMNS} rows={byFn} rowKey={(r) => r.function_name + r.model} empty="No calls in this period." />
      </section>

      <section>
        <h3 className={heading}>By day</h3>
        <DataList label="AI usage by day" columns={DAY_COLUMNS} rows={byDay} rowKey={(r) => r.day} empty="No calls in this period." />
      </section>

      {actions.length > 0 && (
        <section>
          <h3 className={heading}>Assistant actions (errors = failed)</h3>
          <DataList label="Assistant actions" columns={ACTION_COLUMNS} rows={actions} rowKey={(a) => a.kind} />
        </section>
      )}
    </div>
  )
}
