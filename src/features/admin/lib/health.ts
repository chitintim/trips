/**
 * The admin "Health" tab: the shape of what the RPC `admin_health()` returns (site admins only; migration
 * 20261222100000_admin_health.sql) and the small pure helpers around it. The words and the green/amber/red of every
 * card are decided in the database, so this file only checks the shape and counts. One exception: see flagMissingUnsubscribe.
 */
import { callRpc } from '../../../lib/callRpc'

export type HealthStatus = 'green' | 'amber' | 'red'

export interface HealthCheck {
  key: string
  title: string
  status: HealthStatus
  summary: string
  todo: string
  /** Extra facts for the card (lists, counts). Free-form per card; read defensively. */
  details: Record<string, unknown>
}

export interface HealthReport {
  generatedAt: string | null
  overall: HealthStatus
  checks: HealthCheck[]
}

const STATUSES: readonly HealthStatus[] = ['green', 'amber', 'red']
const asStatus = (v: unknown): HealthStatus => (STATUSES.includes(v as HealthStatus) ? (v as HealthStatus) : 'amber')
const asText = (v: unknown): string => (typeof v === 'string' ? v : '')

/** Reads the RPC answer. A card that is malformed is shown as amber with what we have, never dropped silently. */
export function parseHealthReport(raw: unknown): HealthReport {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const list = Array.isArray(o.checks) ? o.checks : []
  const checks: HealthCheck[] = list.map((c, i) => {
    const r = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>
    const details = r.details && typeof r.details === 'object' && !Array.isArray(r.details) ? (r.details as Record<string, unknown>) : {}
    return {
      key: asText(r.key) || `check-${i}`,
      title: asText(r.title) || 'Check',
      status: asStatus(r.status),
      summary: asText(r.summary),
      todo: asText(r.todo),
      details,
    }
  })
  flagMissingUnsubscribe(checks)
  return { generatedAt: typeof o.generated_at === 'string' ? o.generated_at : null, overall: worstStatus(checks.map((c) => c.status)), checks }
}

/**
 * The reminder run records `unsubscribe_links_available: false` when it had to send without stop links (auto-chase/handler.ts).
 * The database keeps that in the daily run's counts but has no wording for it, so it is put on the email card here.
 */
function flagMissingUnsubscribe(checks: HealthCheck[]): void {
  const counts = checks.find((c) => c.key === 'daily_run')?.details.counts as Record<string, unknown> | undefined
  const card = checks.find((c) => c.key === 'emails')
  if (!card || counts?.unsubscribe_links_available !== false) return
  if (card.status === 'green') card.status = 'amber'
  card.summary = `Reminder emails are going out without an unsubscribe link. ${card.summary}`
  card.todo = 'In Supabase, Edge Functions, Secrets, check that UNSUBSCRIBE_SECRET is set (at least 16 characters). The next hourly run clears this.'
}

/** The worst of a list of colours; an empty list is green. */
export function worstStatus(list: readonly HealthStatus[]): HealthStatus {
  if (list.includes('red')) return 'red'
  if (list.includes('amber')) return 'amber'
  return 'green'
}

/** How many cards are not green, for the dot beside the tab. */
export function problemCount(report: HealthReport | undefined | null): number {
  return report ? report.checks.filter((c) => c.status !== 'green').length : 0
}

/** The words for a colour, so the colour is never the only signal. */
export const STATUS_WORDS: Record<HealthStatus, string> = { green: 'All good', amber: 'Look at this', red: 'Needs you' }

export interface ClientErrorGroup {
  message: string
  count: number
  versions: string[]
}

/** The grouped browser errors out of the 'client_errors' card. */
export function clientErrorGroups(check: HealthCheck | undefined): ClientErrorGroup[] {
  const list = check?.details.by_message
  if (!Array.isArray(list)) return []
  return list.map((g) => {
    const r = (g && typeof g === 'object' ? g : {}) as Record<string, unknown>
    return {
      message: asText(r.message),
      count: Number.isFinite(Number(r.count)) ? Number(r.count) : 0,
      versions: Array.isArray(r.versions) ? r.versions.filter((v): v is string => typeof v === 'string') : [],
    }
  })
}

export async function fetchAdminHealth(rpc: typeof callRpc = callRpc): Promise<HealthReport> {
  const { data, error } = await rpc<unknown>('admin_health', {})
  if (error) throw new Error(error.message)
  return parseHealthReport(data)
}
