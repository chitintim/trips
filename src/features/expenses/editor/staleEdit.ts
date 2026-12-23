import { useCallback, useEffect, useState } from 'react'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'

/** Plain words for what someone else changed (only the things a person would notice); empty when nothing visible differs. */
export function describeExpenseChanges(before: ExpenseWithDetails, after: ExpenseWithDetails): string[] {
  const out: string[] = []
  if (before.amount !== after.amount || before.currency !== after.currency) out.push('the amount')
  if (before.description !== after.description) out.push('what it was for')
  if (before.paid_by !== after.paid_by) out.push('who paid')
  if (before.payment_date !== after.payment_date) out.push('the date')
  const items = (e: ExpenseWithDetails) => JSON.stringify([...(e.line_items ?? [])].map((l) => [l.id, l.name_original, l.quantity, l.total_amount]).sort())
  if (items(before) !== items(after)) out.push('the items')
  const claims = (e: ExpenseWithDetails) => JSON.stringify([...(e.claims ?? [])].map((c) => [c.line_item_id, c.user_id, c.quantity_claimed]).sort())
  if (claims(before) !== claims(after)) out.push('who had what')
  const split = (e: ExpenseWithDetails) => JSON.stringify([...(e.splits ?? [])].map((s) => [s.user_id, s.amount]).sort())
  if (split(before) !== split(after)) out.push('the split')
  return out
}

/** The sentence shown above the form after a refused save because the expense had changed. */
export function staleEditNotice(changes: string[]): string {
  const what = changes.length === 0 ? '' : changes.length === 1 ? ` (${changes[0]})` : ` (${changes.slice(0, -1).join(', ')} and ${changes[changes.length - 1]})`
  return `Someone else changed this expense while you were editing${what}. What you typed is kept. Check it, then save again to apply your version.`
}

/**
 * The expense an edit form saves against. It starts as the record the form was opened with. When a save is refused because someone else changed the
 * expense (`stale`), the form keeps everything the person typed (the draft lives elsewhere) but re-bases on the freshly loaded record, so the next
 * Save is checked against what is really stored instead of failing forever with the same refusal.
 */
export function useStaleEditBase(editing: ExpenseWithDetails | null, live: ExpenseWithDetails[]) {
  const [base, setBase] = useState<ExpenseWithDetails | null>(editing)
  const [waiting, setWaiting] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const latest = editing ? live.find((e) => e.id === editing.id) ?? null : null

  useEffect(() => {
    if (!waiting || !base || !latest || latest.updated_at === base.updated_at) return
    setNotice(staleEditNotice(describeExpenseChanges(base, latest)))
    setBase(latest)
    setWaiting(false)
  }, [waiting, base, latest])

  /** Call from the save's catch block with whatever was thrown. */
  const onSaveError = useCallback((err: unknown) => {
    const hint = err && typeof err === 'object' ? (err as { hint?: unknown }).hint : null
    if (hint === 'stale') setWaiting(true)
  }, [])
  const clearNotice = useCallback(() => setNotice(null), [])
  /** This form's own write moved the version (and the form stays open): the next save is checked against it. */
  const noteOwnWrite = useCallback((updatedAt: string) => setBase((b) => (b ? { ...b, updated_at: updatedAt } : b)), [])
  return { base: base ?? editing, notice, onSaveError, noteOwnWrite, clearNotice, waitingForReload: waiting }
}
