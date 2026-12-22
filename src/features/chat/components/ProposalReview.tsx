import { useEffect, useMemo, useRef, useState } from 'react'
import { ARCHIVED_REFUSAL, tripWriteState } from '../../trip-lifecycle/lib/tripWritable'
import { useQueryClient } from '@tanstack/react-query'
import { Badge, Button, Card, useToast } from '../../../components/ui'
import { useAuth } from '../../../hooks/useAuth'
import { queryKeys } from '../../../lib/queries/queryKeys'
import { useSections } from '../../../lib/queries/usePlanning'
import { useUpdateProposalStatus, type AiProposal } from '../../../lib/queries/useProposals'
import { useTripActivityLog } from '../../organizer/lib/activity'
import {
  applyAction,
  describeAction,
  parseProposalActions,
  loadAppliedKeys,
  saveAppliedKey,
  type ParsedActionEntry,
  type RefMap,
} from '../lib/applyProposal'
import { claimProposalAction, readAppliedEntries, recordProposalCreated, releaseProposalAction } from '../lib/proposalClaims'
import { ProposalActionEditSheet } from './ProposalActionEditSheet'
import type { ProposedAction } from '../../../shared/contracts/aiProposal'
import type { Trip } from '../../../types'
import { friendlyMessage } from '../../../lib/errors/friendlyError'

type CardStatus = 'pending' | 'applying' | 'applied' | 'discarded' | 'error'

export interface ProposalReviewProps {
  proposal: AiProposal
  trip: Trip
}

/**
 * Review cards for one ai_proposals row (plan §13.2): each ProposedAction
 * renders as a card with per-card Approve / Edit / Discard plus an
 * Approve-all — except delete_request, which is excluded from bulk apply
 * and needs an individual two-step confirm (danger styling). Applies run
 * under the reviewing user's JWT; idempotency keys already applied (this
 * or a previous session) are skipped.
 */
export function ProposalReview({ proposal, trip }: ProposalReviewProps) {
  const { user } = useAuth()
  const { showToast } = useToast()
  const queryClient = useQueryClient()
  const updateStatus = useUpdateProposalStatus(trip.id)
  const logActivity = useTripActivityLog(trip.id)
  const { data: sections } = useSections(trip.id)

  // Delete cards are never shown (their text came from the model, not from the thing being deleted): deleting is done on the real screen.
  const entries = useMemo(() => parseProposalActions(proposal.actions).filter((e) => e.action?.type !== 'delete_request'), [proposal.actions])

  // id -> title lookups for review-card summaries (describeAction's ctx
  // param): options/sections that already exist, PLUS every create_section
  // action in THIS SAME proposal keyed as `ref:<idempotency_key>` so a
  // move_option/create_option targeting a not-yet-applied new question
  // still shows its wording instead of a bare ref token.
  const optionTitles = useMemo(() => {
    const map = new Map<string, string>()
    for (const section of sections || []) {
      for (const option of section.options) map.set(option.id, option.title)
    }
    return map
  }, [sections])
  const sectionTitles = useMemo(() => {
    const map = new Map<string, string>()
    for (const section of sections || []) map.set(section.id, section.title)
    for (const entry of entries) {
      if (entry.action?.type === 'create_section') map.set(`ref:${entry.action.idempotency_key}`, entry.action.title)
    }
    return map
  }, [sections, entries])
  const describeCtx = useMemo(() => ({ optionTitles, sectionTitles }), [optionTitles, sectionTitles])

  // idempotency_key -> real id for create_section actions applied earlier
  // (see applyProposal.ts's RefMap/resolveRef) — a plain mutable ref (not
  // state) since it's bookkeeping for the apply calls, not something that
  // should trigger a re-render on its own. It is seeded from the ids the
  // server remembers (ai_proposals.applied_keys), so a "ref:" still
  // resolves after a reload or on another device.
  const refsRef = useRef<RefMap>(new Map())
  const serverApplied = useMemo(() => readAppliedEntries((proposal as { applied_keys?: unknown }).applied_keys), [proposal])
  for (const applied of serverApplied) if (applied.createdId && !refsRef.current.has(applied.key)) refsRef.current.set(applied.key, applied.createdId)

  const [statuses, setStatuses] = useState<Record<string, CardStatus>>(() => {
    const local = loadAppliedKeys(proposal.id)
    const initial: Record<string, CardStatus> = {}
    for (const entry of entries) initial[entry.key] = local.has(entry.key) || serverApplied.some((a) => a.key === entry.key) ? 'applied' : 'pending'
    return initial
  })
  // Another device (or organiser) applied an action while this one was open: its card turns to "Applied" here too.
  useEffect(() => {
    if (serverApplied.length === 0) return
    setStatuses((prev) => {
      let changed = false
      const next = { ...prev }
      for (const applied of serverApplied) {
        if (next[applied.key] === 'pending') {
          next[applied.key] = 'applied'
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [serverApplied])
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [overrides, setOverrides] = useState<Record<string, ProposedAction>>({})
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const [armedDeleteKey, setArmedDeleteKey] = useState<string | null>(null)
  const [bulkApplying, setBulkApplying] = useState(false)

  const setStatus = (key: string, status: CardStatus) => setStatuses((prev) => ({ ...prev, [key]: status }))

  const effectiveAction = (entry: ParsedActionEntry): ProposedAction | null => overrides[entry.key] ?? entry.action

  const finalizeIfDone = async (nextStatuses: Record<string, CardStatus>) => {
    const values = entries.map((e) => nextStatuses[e.key])
    if (values.some((s) => s === 'pending' || s === 'applying')) return
    const appliedCount = values.filter((s) => s === 'applied').length
    const problemCount = values.filter((s) => s === 'discarded' || s === 'error').length
    const status = appliedCount === 0 ? 'rejected' : problemCount > 0 ? 'partially_applied' : 'approved'
    try {
      await updateStatus.mutateAsync({
        id: proposal.id,
        status,
        reviewedBy: user?.id,
        appliedAt: appliedCount > 0 ? new Date().toISOString() : undefined,
      })
      if (appliedCount > 0) {
        logActivity({
          verb: 'proposal_applied',
          entity: { type: 'ai_proposal', id: proposal.id, label: `${appliedCount} change${appliedCount === 1 ? '' : 's'}` },
          metadata: { applied: appliedCount, total: entries.length },
        })
      }
    } catch {
      // Status bookkeeping failure shouldn't undo the applied writes; the
      // proposal stays pending and applied keys are remembered locally.
    }
  }

  /** `quiet`: part of "Approve all", which says once at the end how it went (a proposal can hold 60 changes). */
  const applyOne = async (entry: ParsedActionEntry, quiet = false): Promise<boolean> => {
    const action = effectiveAction(entry)
    if (!action || !user) return false
    setStatus(entry.key, 'applying')
    let claim: Awaited<ReturnType<typeof claimProposalAction>> | null = null
    try {
      // Claim first: if another device already applied this one, nothing is written twice.
      claim = await claimProposalAction(proposal.id, entry.key)
      if (claim === 'already') {
        saveAppliedKey(proposal.id, entry.key)
        if (!quiet) showToast({ type: 'info', message: 'Already done', description: 'This change was already approved, here or on another device.' })
        queryClient.invalidateQueries({ queryKey: queryKeys.proposals(trip.id) })
        return true
      }
      const createdRef = await applyAction(action, { tripId: trip.id, userId: user.id, baseCurrency: trip.base_currency || 'GBP' }, refsRef.current)
      if (createdRef) {
        refsRef.current.set(action.idempotency_key, createdRef.id)
        if (claim === 'claimed') await recordProposalCreated(proposal.id, entry.key, createdRef.id)
      }
      saveAppliedKey(proposal.id, entry.key)
      const desc = describeAction(action, describeCtx)
      if (!quiet) showToast({ type: 'success', message: `${desc.title} — done`, description: desc.summary })
      queryClient.invalidateQueries({ queryKey: queryKeys.trip(trip.id) })
      return true
    } catch (err) {
      // The write did not happen: give the claim back so the card can be tried again.
      if (claim === 'claimed') await releaseProposalAction(proposal.id, entry.key)
      setErrors((prev) => ({ ...prev, [entry.key]: friendlyMessage(err) }))
      if (!quiet) showToast({ type: 'error', message: "Couldn't apply change", description: friendlyMessage(err) })
      return false
    }
  }

  const handleApprove = async (entry: ParsedActionEntry) => {
    const ok = await applyOne(entry)
    const next = { ...statuses, [entry.key]: ok ? ('applied' as const) : ('error' as const) }
    setStatuses(next)
    await finalizeIfDone(next)
  }

  const handleDiscard = async (entry: ParsedActionEntry) => {
    const next = { ...statuses, [entry.key]: 'discarded' as const }
    setStatuses(next)
    await finalizeIfDone(next)
  }

  const handleApproveAll = async () => {
    setBulkApplying(true)
    const next = { ...statuses }
    let done = 0
    let failed = 0
    for (const entry of entries) {
      if (next[entry.key] !== 'pending') continue
      const action = effectiveAction(entry)
      if (!action || action.type === 'delete_request') continue // deletes are never bulk-approved
      const ok = await applyOne(entry, true)
      if (ok) done++
      else failed++
      next[entry.key] = ok ? 'applied' : 'error'
      setStatuses({ ...next })
    }
    setBulkApplying(false)
    const changes = (n: number) => `${n} change${n === 1 ? '' : 's'}`
    if (failed > 0) showToast({ type: 'error', message: `Couldn't apply ${changes(failed)}`, description: `${done} applied. The ones that failed are marked below.` })
    else if (done > 0) showToast({ type: 'success', message: `${changes(done)} applied` })
    await finalizeIfDone(next)
  }

  const pendingEntries = entries.filter((e) => statuses[e.key] === 'pending')
  const bulkable = pendingEntries.filter((e) => {
    const a = effectiveAction(e)
    return a && a.type !== 'delete_request'
  })

  const editingEntry = editingKey ? entries.find((e) => e.key === editingKey) : null
  // An archived trip is read-only: the suggestions stay readable, with the reason instead of buttons.
  const readOnly = tripWriteState(trip).archived

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
          ✨ Proposed changes ({entries.length}) — nothing is applied until you approve it
        </p>
        {!readOnly && bulkable.length > 1 && (
          <Button size="sm" variant="secondary" onClick={handleApproveAll} isLoading={bulkApplying}>
            Approve all ({bulkable.length})
          </Button>
        )}
      </div>

      {readOnly && <p className="text-sm text-[var(--text-secondary)]">{ARCHIVED_REFUSAL}</p>}

      {entries.map((entry) => {
        const action = effectiveAction(entry)
        const status = statuses[entry.key]
        const desc = action ? describeAction(action, describeCtx) : null
        const isArmed = armedDeleteKey === entry.key

        return (
          <Card key={entry.key} variant="flat" className={desc?.isDelete ? 'border border-danger-300' : ''}>
            <Card.Content>
              <div className="flex items-start gap-3">
                <span className="text-xl" aria-hidden="true">
                  {desc?.icon ?? '⚠️'}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-[var(--text-primary)]">
                      {desc?.title ?? 'Invalid suggestion'}
                    </span>
                    {desc && (
                      <Badge variant={desc.isDelete ? 'error' : 'neutral'} size="sm">
                        {desc.target}
                      </Badge>
                    )}
                    {status === 'applied' && (
                      <Badge variant="success" size="sm">
                        Applied
                      </Badge>
                    )}
                    {status === 'discarded' && (
                      <Badge variant="neutral" size="sm">
                        Discarded
                      </Badge>
                    )}
                    {status === 'error' && (
                      <Badge variant="error" size="sm">
                        Failed
                      </Badge>
                    )}
                  </div>
                  <p className="mt-0.5 text-sm text-[var(--text-secondary)] break-words">
                    {desc?.summary ?? `This suggested change can't be read (${entry.error}). Edit it into shape or discard it.`}
                  </p>
                  {status === 'error' && errors[entry.key] && (
                    <p className="mt-1 text-xs text-[var(--text-danger)]">{errors[entry.key]}</p>
                  )}

                  {!readOnly && status === 'pending' && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {desc?.isDelete ? (
                        isArmed ? (
                          <>
                            <Button size="sm" variant="danger" onClick={() => handleApprove(entry)}>
                              Yes, delete it
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => setArmedDeleteKey(null)}>
                              Keep it
                            </Button>
                          </>
                        ) : (
                          <Button size="sm" variant="danger" onClick={() => setArmedDeleteKey(entry.key)}>
                            Delete…
                          </Button>
                        )
                      ) : (
                        action && (
                          <Button size="sm" onClick={() => handleApprove(entry)}>
                            Approve
                          </Button>
                        )
                      )}
                      {!desc?.isDelete && (
                        <Button size="sm" variant="ghost" onClick={() => setEditingKey(entry.key)}>
                          Edit
                        </Button>
                      )}
                      <Button size="sm" variant="ghost" onClick={() => handleDiscard(entry)}>
                        Discard
                      </Button>
                    </div>
                  )}
                  {!readOnly && status === 'error' && action && (
                    <div className="mt-2">
                      <Button size="sm" variant="secondary" onClick={() => handleApprove(entry)}>
                        Try again
                      </Button>
                    </div>
                  )}
                  {status === 'applying' && <p className="mt-2 text-xs text-[var(--text-muted)]">Applying…</p>}
                </div>
              </div>
            </Card.Content>
          </Card>
        )
      })}

      {editingEntry && (
        <ProposalActionEditSheet
          key={editingEntry.key}
          isOpen
          onClose={() => setEditingKey(null)}
          tripId={trip.id}
          action={effectiveAction(editingEntry) ?? ((editingEntry.raw ?? {}) as Record<string, unknown>)}
          onSave={(edited) => setOverrides((prev) => ({ ...prev, [editingEntry.key]: edited }))}
        />
      )}
    </div>
  )
}
