import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Modal, Button, SheetForm, TextArea, Chip, Spinner, useToast } from '../../../components/ui'
import { queryKeys } from '../../../lib/queries/queryKeys'
import { useProposals } from '../../../lib/queries/useProposals'
import { ProposalReview } from '../../chat/components/ProposalReview'
import { requestReorganizePlan, ReorganizeQuotaError } from '../lib/reorganizeClient'
import type { Trip } from '../../../types'
import { friendlyMessage } from '../../../lib/errors/friendlyError'

export interface OrganizeSheetProps {
  isOpen: boolean
  onClose: () => void
  trip: Trip
}

const INSTRUCTION_CHIPS = [
  'Turn rental lists into own-choice questions',
  'Extract dates & prices from descriptions',
  'Group restaurants by evening',
]

type Stage = 'form' | 'running' | 'result' | 'quota_limited'

/**
 * "Organise with AI" (UPGRADE_MASTER_PLAN.md §13 build brief, organizer-only):
 * an on-demand tidy-up pass over the whole plan — the reorganize-plan edge
 * function reads the trip's current questions/options/timeline, drafts a
 * batch of ProposedActions (matrix -> catalog consolidation, prose-fact
 * extraction, question-style titles), and stages them as ai_proposals rows.
 * Nothing changes until the organizer reviews and approves each card here
 * (same ProposalReview component the chat feature uses) — this sheet is
 * just a dedicated entry point + inline result view, not a second apply
 * path. The proposals also surface automatically as "orphan" cards next
 * time the trip chat is opened (ChatSheet already renders any pending
 * proposal for the trip), so closing this sheet without reviewing
 * everything loses nothing.
 */
export function OrganizeSheet({ isOpen, onClose, trip }: OrganizeSheetProps) {
  const { showToast } = useToast()
  const queryClient = useQueryClient()
  const { data: proposals } = useProposals(isOpen ? trip.id : undefined)

  const [instructions, setInstructions] = useState('')
  const [contextText, setContextText] = useState('')
  const [stage, setStage] = useState<Stage>('form')
  const [summary, setSummary] = useState('')
  const [proposalIds, setProposalIds] = useState<string[]>([])
  const [quotaMessage, setQuotaMessage] = useState('')

  const reset = () => {
    setInstructions('')
    setContextText('')
    setStage('form')
    setSummary('')
    setProposalIds([])
    setQuotaMessage('')
  }

  const handleClose = () => {
    // Nothing to lose on close — any staged proposals already persisted
    // server-side and reappear next time chat/this sheet is opened.
    reset()
    onClose()
  }

  const toggleChip = (phrase: string) => {
    setInstructions((prev) => {
      if (prev.includes(phrase)) return prev
      return prev.trim() ? `${prev.trim()}; ${phrase}` : phrase
    })
  }

  const handleRun = async () => {
    setStage('running')
    try {
      const result = await requestReorganizePlan({
        trip_id: trip.id,
        instructions: instructions.trim() || undefined,
        context_text: contextText.trim() || undefined,
      })
      await queryClient.invalidateQueries({ queryKey: queryKeys.proposals(trip.id) })
      setSummary(result.summary)
      setProposalIds(result.proposal_ids)
      setStage('result')
    } catch (err) {
      if (err instanceof ReorganizeQuotaError) {
        setQuotaMessage(err.message) // raw-error-ok: the limit's own sentence
        setStage('quota_limited')
        return
      }
      showToast({ type: 'error', message: "Couldn't organise the plan", description: friendlyMessage(err) })
      setStage('form')
    }
  }

  const resultProposals = (proposals || []).filter((p) => proposalIds.includes(p.id))

  return (
    <Modal isOpen={isOpen} onClose={handleClose} size="lg" title="Organise with AI">
      <div className="space-y-4">
        {stage === 'form' && (
          <SheetForm onSubmit={handleRun} submitLabel="Organise with AI" autoFocusSingleField={false}>
            <p className="text-body text-[var(--text-secondary)]">
              The assistant tidies the plan: price lists become own-choice questions, and days, times and prices are pulled out of descriptions.
              Nothing changes until you approve each suggestion.
            </p>

            <div className="space-y-2">
              <TextArea
                label="Anything specific to tidy up? (optional)"
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                rows={3}
                placeholder="e.g. Turn the ski rental options into one own-choice question"
              />
              <div className="flex flex-wrap gap-2">
                {INSTRUCTION_CHIPS.map((phrase) => (
                  <Chip key={phrase} onClick={() => toggleChip(phrase)} disabled={instructions.includes(phrase)}>
                    {phrase}
                  </Chip>
                ))}
              </div>
            </div>

            <TextArea
              label="Paste extra context (optional)"
              value={contextText}
              onChange={(e) => setContextText(e.target.value)}
              rows={4}
              placeholder="Paste a WhatsApp planning thread or notes to fold in"
            />
          </SheetForm>
        )}

        {stage === 'running' && (
          <div role="status" className="flex flex-col items-center gap-3 py-8 text-center">
            <Spinner size="lg" />
            <p className="text-body font-medium text-[var(--text-primary)]">Reading your whole plan and drafting suggestions…</p>
            <p className="max-w-xs text-meta text-[var(--text-muted)]">This can take up to a minute. Nothing is applied until you review it.</p>
          </div>
        )}

        {stage === 'quota_limited' && (
          <div className="space-y-4 py-4 text-center">
            <p className="text-body text-[var(--text-secondary)]">{quotaMessage}</p>
            <Button variant="secondary" onClick={handleClose}>
              Close
            </Button>
          </div>
        )}

        {stage === 'result' && (
          <div className="space-y-4">
            <p className="rounded-card bg-[var(--surface-sunken)] p-4 text-body text-[var(--text-primary)]">{summary}</p>

            {resultProposals.length > 0 ? (
              <div className="space-y-4">
                {resultProposals.map((proposal) => (
                  <ProposalReview key={proposal.id} proposal={proposal} trip={trip} />
                ))}
              </div>
            ) : (
              <p className="text-body text-[var(--text-muted)]">
                Nothing suggested this time. Suggestions also show up in the trip chat.
              </p>
            )}

            <div className="flex flex-wrap justify-end gap-3 border-t border-[var(--border-subtle)] pt-4">
              <Button variant="quiet" onClick={reset}>
                Run again
              </Button>
              <Button variant="secondary" onClick={handleClose}>
                Done
              </Button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}
