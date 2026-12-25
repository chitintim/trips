import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Card, Chip, Modal, useToast } from '../../../components/ui'
import { useAuth } from '../../../hooks/useAuth'
import { useUnsavedChangesGuard } from '../../../lib/forms'
import { toMinorUnits } from '../../../lib/money'
import { useSetReceiptClaims, useShareLeftovers } from '../../../lib/queries/useExpenses'
import { useClaimResponses } from '../../../lib/queries/useClaimResponses'
import { useTrip } from '../../../lib/queries/useTrip'
import { useTripPermissions } from '../../../hooks/useTripPermissions'
import type { ReceiptClaimEntry } from '../../../lib/queries/useExpenses'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import type { Expense } from '../../../types'
import { formatMoneyMinor } from '../lib/formatMoney'
import { claimLeftoverAmount, claimLeftoverQuantity, claimOwnAmount, claimOwnQuantity, hasOwnClaim } from '../lib/balances'
import { formatClaimQuantity } from './claimFractions'
import { labelOfUser } from './claimPeople'
import { useReceiptPeople } from './useReceiptPeople'
import { shareLineMinor, hasDirectUnitClaims, REPLACES_OWN_ENTRIES_WARNING } from './claimMath'
import { describeClaimError } from './claimErrors'
import { leftoverFollowUp } from './leftoverReshare'
import { LEAVE_IT_FOR_NOW, SORT_OUT_THE_REST, canEditItems, editExpenseUrl, staysWithLine, unassignedPrompt } from './claimDone'
import { SendToTableSheet } from './SendToTableSheet'
import { ReceiptTableStatus } from './ReceiptTableStatus'
import { ClaimFoot } from './ClaimFoot'
import { useStayPut } from '../../../components/ui/useStayPut'
import { countToTell, receiptTableSupport, summarizeReplies } from './receiptTable'
import type { ClaimRow, LineRow } from './claimMath'

/** Who a line belongs to: a list of people (shared equally) or the whole table. */
type Assign = string[] | 'all'

const SAVE_DELAY_MS = 1200
const EQUAL_TOLERANCE = 0.011

function sameAssign(a: Assign, b: Assign): boolean {
  if (a === 'all' || b === 'all') return a === b
  return a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i])
}

export interface WhoHadWhatProps {
  expense: Expense
  lineItems: LineRow[]
  claims: ClaimRow[]
  participants: ParticipantWithUser[]
  /** Balances are frozen: show, don't change. */
  disabled?: boolean
  /** Called after everything has been saved and the person taps "Done" (and, if items are unassigned, chose "Leave it for now"). */
  onDone?: () => void
  /** Open the leftovers sheet (hidden when not available). */
  onOpenLeftovers?: () => void
  /** The claim-link row, drawn inside the summary card. */
  share?: ReactNode
}

/**
 * "Who had what" -- the payer (or someone who manages the trip) puts people on
 * each line: tap a name = that person had it, tap several = shared equally,
 * Everyone = a table item. Also "pass the phone": friends tap their own name.
 *
 * Saving: every tap is shown at once (the screen never waits on the network).
 * About a second after the last tap only the lines that CHANGED are sent
 * (the server replaces each listed line and touches no other), so a retry is
 * always safe. A failed save keeps every tap, says so, and offers "Try again";
 * it also retries by itself when the phone comes back online. "Done" saves
 * anything still pending before it leaves.
 */
// one-primary: "Done" is the page's; the other two are alternatives inside the "leave it for now?" sheet
export function WhoHadWhat({ expense, lineItems, claims, participants, disabled: frozen = false, onDone, onOpenLeftovers, share }: WhoHadWhatProps) {
  const { showToast } = useToast()
  const navigate = useNavigate()
  const { user } = useAuth()
  const setClaims = useSetReceiptClaims()
  const shareLeftovers = useShareLeftovers()
  const currency = expense.currency
  const people = useReceiptPeople(expense, participants, claims, lineItems)
  const peopleIds = useMemo(() => people.map((p) => p.id), [people])

  const labelOf = useCallback((id: string) => people.find((p) => p.id === id)?.label ?? 'Someone', [people])

  // Receipts phase 2 (send to the table, deadline, replies).
  const responses = useClaimResponses(expense.trip_id)
  const { data: trip } = useTrip(expense.trip_id)
  const { canManageTrip } = useTripPermissions(trip)
  const support = receiptTableSupport({ expense, responsesAvailable: responses.available })
  // A CLOSED receipt (leftovers shared) is final for claim edits, the payer's too, until it is reopened from the status card below.
  const closed = support.phase === 'closed'
  const disabled = frozen || closed
  const [sendOpen, setSendOpen] = useState(false)
  const noticesEnabled = trip ? trip.receipt_notices_enabled !== false : null
  const replies = useMemo(
    () => summarizeReplies({ peopleIds, payerId: expense.paid_by, responses: responses.rows, expenseId: expense.id, participants }),
    [peopleIds, expense.paid_by, expense.id, responses.rows, participants]
  )
  const leftoversText = useMemo(() => {
    const byUser = new Map<string, number>()
    for (const c of claims) {
      const m = toMinorUnits(claimLeftoverAmount(c), currency)
      if (m > 0) byUser.set(c.user_id, (byUser.get(c.user_id) ?? 0) + m)
    }
    return [...byUser].map(([id, m]) => `${labelOf(id)} ${formatMoneyMinor(m, currency)}`).join(' · ')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claims, currency, people])

  // What the server has: per line, who is on it (the leftover share inside a row is derived and ignored here: only each row's own part counts).
  const serverLines = useMemo(() => {
    const result = new Map<string, { assign: Assign; custom: string | null; /** Not all of the line is picked yet. */ short: boolean; amounts: Map<string, number>; leftovers: Map<string, number>; hasLeftover: boolean }>()
    for (const li of lineItems) {
      const rows = claims.filter((c) => c.line_item_id === li.id)
      const own = rows.filter(hasOwnClaim)
      const amounts = new Map<string, number>()
      for (const r of own) amounts.set(r.user_id, (amounts.get(r.user_id) ?? 0) + toMinorUnits(claimOwnAmount(r), currency))
      const leftovers = new Map<string, number>()
      for (const r of rows) {
        const m = toMinorUnits(claimLeftoverAmount(r), currency)
        if (m > 0) leftovers.set(r.user_id, (leftovers.get(r.user_id) ?? 0) + m)
      }
      const ids = [...new Set(own.map((r) => r.user_id))]
      const qtys = ids.map((id) => own.filter((r) => r.user_id === id).reduce((s, r) => s + claimOwnQuantity(r), 0))
      const sum = qtys.reduce((a, b) => a + b, 0)
      const uneven = qtys.length > 0 && Math.max(...qtys) - Math.min(...qtys) > EQUAL_TOLERANCE
      const partial = ids.length > 0 && !li.shared_by_all && Math.abs(sum - li.quantity) > EQUAL_TOLERANCE
      let custom: string | null = null
      if (uneven || partial) custom = ids.map((id) => `${formatClaimQuantity(own.filter((r) => r.user_id === id).reduce((s, r) => s + claimOwnQuantity(r), 0))} ${labelOf(id)}`).join(' · ')
      result.set(li.id, {
        assign: li.shared_by_all ? 'all' : ids,
        custom,
        short: partial && sum < li.quantity,
        amounts,
        leftovers,
        hasLeftover: rows.some((c) => claimLeftoverAmount(c) > 0 || claimLeftoverQuantity(c) > 0),
      })
    }
    return result
  }, [lineItems, claims, currency, labelOf])

  // Local taps (shown at once) and what we last saved successfully.
  const [local, setLocal] = useState<Record<string, Assign>>({})
  const [saved, setSaved] = useState<Record<string, Assign>>({})
  const [undoStack, setUndoStack] = useState<Array<{ lineId: string; prev: Assign | undefined }>>([])
  const [assignee, setAssignee] = useState<string | null>(null)
  // The line whose "Start again" is waiting for a yes (it would replace what people entered themselves).
  // "Start again", "Keep" and "Replace" take each other's place: the focus stays on their line.
  const stayPut = useStayPut()
  const [confirmReset, setConfirmReset] = useState<string | null>(null)
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [leavePrompt, setLeavePrompt] = useState(false)
  const [showOriginal, setShowOriginal] = useState(false)
  const doneRef = useRef<HTMLButtonElement>(null)

  const localRef = useRef(local)
  const savedRef = useRef(saved)
  const serverRef = useRef(serverLines)
  const expenseRef = useRef(expense)
  const claimsRef = useRef(claims)
  expenseRef.current = expense
  claimsRef.current = claims
  localRef.current = local
  savedRef.current = saved
  serverRef.current = serverLines
  const inFlight = useRef(false)
  const again = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const baseline = useCallback((lineId: string): Assign => savedRef.current[lineId] ?? serverRef.current.get(lineId)?.assign ?? [], [])

  const dirtyLineIds = useMemo(
    () => Object.keys(local).filter((id) => !sameAssign(local[id], saved[id] ?? serverLines.get(id)?.assign ?? [])),
    [local, saved, serverLines]
  )

  // Once the server agrees with a tap, stop shadowing it, so later changes by
  // other people show up.
  useEffect(() => {
    setLocal((prev) => {
      let changed = false
      const next = { ...prev }
      for (const id of Object.keys(prev)) {
        const server = serverLines.get(id)?.assign
        if (server && sameAssign(prev[id], server) && sameAssign(prev[id], savedRef.current[id] ?? prev[id])) {
          delete next[id]
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [serverLines])

  const flush = useCallback(async (): Promise<boolean> => {
    if (timer.current) {
      clearTimeout(timer.current)
      timer.current = null
    }
    if (inFlight.current) {
      again.current = true
      return false
    }
    const ids = Object.keys(localRef.current).filter((id) => !sameAssign(localRef.current[id], baseline(id)))
    if (ids.length === 0) {
      setStatus((s) => (s === 'saving' ? 'saved' : s))
      return true
    }
    const sent: Record<string, Assign> = {}
    const entries: ReceiptClaimEntry[] = ids.map((id) => {
      const a = localRef.current[id]
      sent[id] = a
      return a === 'all' ? { line_item_id: id, shared_by_all: true } : { line_item_id: id, user_ids: a }
    })
    inFlight.current = true
    setStatus('saving')
    let ok = false
    try {
      await setClaims.mutateAsync({ expenseId: expense.id, claims: entries })
      setSaved((prev) => ({ ...prev, ...sent }))
      savedRef.current = { ...savedRef.current, ...sent }
      // The server deletes every claim on a touched line, the leftover shares inside them included, and dust may have been merged
      // into a line we did not touch: if leftovers had been shared ANYWHERE on this receipt, share them again the same way.
      // (This screen is only open to the payer / managers, who are allowed to.)
      if (leftoverFollowUp({ expense: expenseRef.current, claims: claimsRef.current, canShare: true }) === 'reshare') {
        try {
          await shareLeftovers.mutateAsync({ expenseId: expense.id, mode: 'same', currency })
        } catch {
          showToast({ type: 'info', message: 'The shared leftovers need sharing again', description: 'Open "Sort out the rest" to place what is left over.' })
        }
      }
      setErrorMsg(null)
      setStatus('saved')
      ok = true
    } catch (err) {
      setErrorMsg(describeClaimError(err, "Couldn't save"))
      setStatus('error')
    } finally {
      inFlight.current = false
      if (again.current) {
        again.current = false
        void flush()
      }
    }
    return ok
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expense.id, currency, baseline])

  const schedule = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => void flush(), SAVE_DELAY_MS)
  }, [flush])

  // Try again by itself when the connection returns.
  useEffect(() => {
    const online = () => {
      if (Object.keys(localRef.current).some((id) => !sameAssign(localRef.current[id], baseline(id)))) void flush()
    }
    window.addEventListener('online', online)
    return () => {
      window.removeEventListener('online', online)
      if (timer.current) clearTimeout(timer.current)
    }
  }, [flush, baseline])

  useUnsavedChangesGuard(dirtyLineIds.length > 0 || status === 'saving')

  const effective = useCallback((lineId: string): Assign => local[lineId] ?? serverLines.get(lineId)?.assign ?? [], [local, serverLines])

  const setLine = (lineId: string, next: Assign) => {
    if (disabled) return
    setUndoStack((u) => [...u.slice(-49), { lineId, prev: localRef.current[lineId] }])
    setLocal((prev) => ({ ...prev, [lineId]: next }))
    setStatus((s) => (s === 'error' ? 'idle' : s))
    schedule()
  }

  const togglePerson = (lineId: string, personId: string) => {
    const cur = effective(lineId)
    if (cur === 'all') return setLine(lineId, [personId])
    setLine(lineId, cur.includes(personId) ? cur.filter((x) => x !== personId) : [...cur, personId])
  }
  const toggleEveryone = (lineId: string) => setLine(lineId, effective(lineId) === 'all' ? [] : 'all')

  const undo = () => {
    const last = undoStack[undoStack.length - 1]
    if (!last) return
    setUndoStack((u) => u.slice(0, -1))
    // the last Undo takes its own button away: keep the keyboard on the bar
    if (undoStack.length === 1) doneRef.current?.focus()
    setLocal((prev) => {
      const next = { ...prev }
      if (last.prev === undefined) {
        // Back to what the server (or the last save) had.
        next[last.lineId] = savedRef.current[last.lineId] ?? serverRef.current.get(last.lineId)?.assign ?? []
      } else next[last.lineId] = last.prev
      return next
    })
    schedule()
  }

  // Running totals and what is still unassigned (minor units).
  const { totals, unassignedCount, unassignedMinor } = useMemo(() => {
    const totals = new Map<string, number>(peopleIds.map((id) => [id, 0]))
    let unassignedCount = 0
    let unassignedMinor = 0
    for (const li of lineItems) {
      const lineMinor = toMinorUnits(li.total_amount, currency)
      const sv = serverLines.get(li.id)
      const loc = local[li.id]
      let assignedMinor = 0
      if (loc !== undefined) {
        const ids = loc === 'all' ? peopleIds : loc
        const shares = shareLineMinor(lineMinor, ids)
        for (const [id, m] of shares) {
          totals.set(id, (totals.get(id) ?? 0) + m)
          assignedMinor += m
        }
      } else if (sv) {
        for (const [id, m] of sv.amounts) {
          totals.set(id, (totals.get(id) ?? 0) + m)
          assignedMinor += m
        }
      }
      // A closed receipt has had its leftovers shared: that share is where the item went, so it is no longer unassigned.
      if (closed && loc === undefined && sv) {
        for (const [id, m] of sv.leftovers) {
          totals.set(id, (totals.get(id) ?? 0) + m)
          assignedMinor += m
        }
      }
      const left = Math.max(0, lineMinor - assignedMinor)
      if (left > 0) {
        unassignedCount += 1
        unassignedMinor += left
      }
    }
    return { totals, unassignedCount, unassignedMinor }
  }, [lineItems, local, serverLines, peopleIds, currency, closed])

  const handleDone = async () => {
    if (dirtyLineIds.length > 0 || inFlight.current) {
      if (inFlight.current) {
        showToast({ type: 'info', message: 'Still saving — one moment' })
        again.current = true
        return
      }
      const ok = await flush()
      if (!ok) {
        showToast({ type: 'error', message: "Your last changes aren't saved yet", description: 'Your taps are kept. Try again.' })
        return
      }
    }
    if (!disabled && unassignedCount > 0) {
      setLeavePrompt(true)
      return
    }
    finish()
  }

  const showEditItems = canEditItems({ isPayer: !!user && user.id === expense.paid_by, canManageTrip, frozen, closed })
  /** Opens the expense editor on its items (the re-itemise flow); pending taps are saved first. */
  const editItems = async () => {
    if (dirtyLineIds.length > 0 || inFlight.current) {
      const ok = inFlight.current ? false : await flush()
      if (!ok) {
        showToast({ type: 'error', message: "Your last changes aren't saved yet", description: 'Your taps are kept. Try again.' })
        return
      }
    }
    navigate(editExpenseUrl(expense.trip_id, expense.id))
  }

  /** Leaving "Who had what": a receipt that is ready to send goes to the table first (the sheet then leaves); otherwise straight out. */
  const finish = () => {
    if (support.canSend && !disabled) setSendOpen(true)
    else onDone?.()
  }

  const prompt = unassignedPrompt({
    count: unassignedCount,
    minor: unassignedMinor,
    currency,
    payerName: labelOfUser(expense.paid_by, people, participants),
    viewerIsPayer: !!user && user.id === expense.paid_by,
  })

  const assigneeLabel = assignee ? labelOf(assignee) : null

  return (
    <div className="space-y-4 pb-48 has-[[data-pinned-foot=unpinned]]:pb-0">
      {/* One summary: what is left, what each person has so far, where the replies are, and the link. */}
      <Card className="space-y-4">
        <div className="space-y-1">
          <p className="break-words text-body font-semibold text-[var(--text-primary)]" aria-live="polite">
            {unassignedCount === 0
              ? closed && leftoversText
                ? `Everything is picked. Shared as leftovers: ${leftoversText}`
                : 'Everything is picked'
              : `Not picked yet (${unassignedCount} ${unassignedCount === 1 ? 'item' : 'items'} · ${formatMoneyMinor(unassignedMinor, currency)})`}
          </p>
          {unassignedCount > 0 && !closed && (
            <p className="text-meta text-[var(--text-secondary)]">{staysWithLine(labelOfUser(expense.paid_by, people, participants), !!user && user.id === expense.paid_by)}</p>
          )}
          {frozen && <p className="text-meta text-[var(--text-secondary)]">Balances are frozen, so this can't be changed. An organiser can unfreeze them.</p>}
          {closed && !frozen && <p className="text-meta text-[var(--text-secondary)]">This receipt is finished. Reopen it to change anything.</p>}
        </div>

        <ul className="grid grid-cols-1 gap-x-4 gap-y-1 min-[360px]:grid-cols-2" aria-label="So far">
          {people.map((p) => (
            <li key={p.id} className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 break-words text-meta text-[var(--text-secondary)]" title={p.fullName}>
                {p.label}
              </span>
              <span className="text-meta tabular-nums text-[var(--text-primary)]">{formatMoneyMinor(totals.get(p.id) ?? 0, currency)}</span>
            </li>
          ))}
        </ul>

        {!disabled && unassignedCount > 0 && onOpenLeftovers && (
          <Button variant="secondary" fullWidth onClick={onOpenLeftovers}>
            {SORT_OUT_THE_REST}
          </Button>
        )}

        {support.columns && support.hasStatus && (
          <ReceiptTableStatus
            expense={expense}
            tripId={expense.trip_id}
            columns={support.columns}
            replies={replies}
            participants={participants}
            leftoversText={leftoversText}
            frozen={frozen}
          />
        )}

        {share}
      </Card>

      {showEditItems && (
        <div>
          <Button variant="secondary" onClick={() => void editItems()}>
            Edit items
          </Button>
          <p className="mt-1 text-meta text-[var(--text-muted)]">Change names, prices or tax. Items you didn't change stay as people picked them.</p>
        </div>
      )}

      <p className="text-body text-[var(--text-secondary)]">
        Tap a name under each item. Tap several for a shared item, or Everyone for the table. Pass the phone round — friends can tap their own name.
      </p>

      <Card className="space-y-2">
        <p className="text-body font-semibold text-[var(--text-primary)]">Put somebody down…</p>
        <div className="flex flex-wrap gap-3" role="group" aria-label="Put somebody down">
          {people.map((p) => (
            <PersonChip key={p.id} pressed={assignee === p.id} onClick={() => setAssignee(assignee === p.id ? null : p.id)} label={`Put ${p.fullName} down`} title={p.fullName} disabled={disabled}>
              {p.label}
            </PersonChip>
          ))}
        </div>
        <p className="text-meta text-[var(--text-muted)]">
          {assigneeLabel ? `Putting ${assigneeLabel} down: tap each item they had. Tap again to take it off.` : 'Pick a person once, then tap all their items.'}
        </p>
      </Card>

      {lineItems.some((li) => !!li.name_english && !!li.name_original && li.name_original !== li.name_english) && (
        <Button variant="quiet" size="sm" aria-pressed={showOriginal} onClick={() => setShowOriginal((v) => !v)}>
          {showOriginal ? 'Hide the original' : 'Show the original'}
        </Button>
      )}

      <Card noPadding>
        <ul ref={stayPut} className="divide-y divide-[var(--border-subtle)]">
          {lineItems.map((li) => {
            const sv = serverLines.get(li.id)
            const cur = effective(li.id)
            const name = li.name_english || li.name_original
            const sharedCount = cur === 'all' ? people.length : cur.length
            const custom = local[li.id] === undefined ? sv?.custom : null
            return (
              <li key={li.id} data-stay="" className="space-y-2 p-4">
                <button
                  type="button"
                  disabled={disabled || !assignee || !!custom}
                  onClick={() => assignee && togglePerson(li.id, assignee)}
                  className={`flex w-full items-start justify-between gap-3 rounded-control text-left ${assignee && !custom ? 'min-h-11' : ''} disabled:cursor-default`}
                  aria-label={assignee ? `${name}: ${assigneeLabel} ${cur !== 'all' && cur.includes(assignee) ? 'had it, tap to remove' : 'tap to assign'}` : name}
                >
                  <span className="min-w-0">
                    <span className="block break-words text-body font-semibold text-[var(--text-primary)]">
                      <span className="font-normal tabular-nums text-[var(--text-muted)]">{li.line_number}.</span> {name}
                    </span>
                    {showOriginal && li.name_english && li.name_original && li.name_original !== li.name_english && (
                      <span className="block break-words text-meta text-[var(--text-secondary)]">{li.name_original}</span>
                    )}
                    {li.quantity !== 1 && <span className="block text-meta text-[var(--text-muted)]">× {li.quantity}</span>}
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block text-body font-medium tabular-nums text-[var(--text-primary)]">{formatMoneyMinor(toMinorUnits(li.total_amount, currency), currency)}</span>
                    {sharedCount > 1 && !custom && <span className="block text-meta text-[var(--text-muted)]">÷{sharedCount}</span>}
                  </span>
                </button>

                {custom ? (
                  <div className="space-y-2">
                    <p className="text-meta text-[var(--text-secondary)]">{confirmReset === li.id ? `${REPLACES_OWN_ENTRIES_WARNING} Start again?` : `${sv?.short ? 'Picked so far' : 'Split unevenly'}: ${custom}`}</p>
                    {confirmReset === li.id ? (
                      <div className="flex flex-wrap gap-2">
                        <Button variant="secondary" size="sm" onClick={() => setConfirmReset(null)}>
                          Keep
                        </Button>
                        <Button
                          variant="quiet"
                          size="sm"
                          disabled={disabled}
                          onClick={() => {
                            setConfirmReset(null)
                            setLine(li.id, [])
                          }}
                        >
                          Replace
                        </Button>
                      </div>
                    ) : (
                      <Button
                        variant="quiet"
                        size="sm"
                        disabled={disabled}
                        onClick={() => (hasDirectUnitClaims(li, claims.filter((c) => c.line_item_id === li.id)) ? setConfirmReset(li.id) : setLine(li.id, []))}
                      >
                        Start again
                      </Button>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-3" role="group" aria-label={`Who had ${name}`}>
                    {people.map((p) => (
                      <PersonChip key={p.id} pressed={cur !== 'all' && cur.includes(p.id)} onClick={() => togglePerson(li.id, p.id)} label={`${p.fullName}, ${name}`} title={p.fullName} disabled={disabled}>
                        {p.label}
                      </PersonChip>
                    ))}
                    <PersonChip pressed={cur === 'all'} onClick={() => toggleEveryone(li.id)} label={`Everyone, ${name}`} disabled={disabled} wide>
                      Everyone{cur === 'all' ? ` ÷${people.length}` : ''}
                    </PersonChip>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      </Card>

      <ClaimFoot className="pt-2">
        <div className="mx-auto max-w-lg space-y-2 pb-3">
          <SaveStatus status={status} pending={dirtyLineIds.length} errorMsg={errorMsg} onRetry={() => void flush()} />
          <div className="flex flex-wrap items-center gap-2">
            {undoStack.length > 0 && !disabled && (
              <Button variant="quiet" onClick={undo}>
                Undo
              </Button>
            )}
            <Button ref={doneRef} className="flex-1" onClick={handleDone} isLoading={status === 'saving'}>
              {support.canSend && !disabled ? 'Done — send to the table' : 'Done'}
            </Button>
          </div>
        </div>
      </ClaimFoot>

      {support.canSend && (
        <SendToTableSheet
          isOpen={sendOpen}
          onClose={(sent) => {
            setSendOpen(false)
            if (sent) onDone?.()
          }}
          expense={expense}
          tripId={expense.trip_id}
          toTell={countToTell({ peopleIds, senderId: user?.id ?? '', payerId: expense.paid_by, responses: responses.rows, expenseId: expense.id })}
          noticesEnabled={noticesEnabled}
          canManageTrip={canManageTrip}
        />
      )}

      <Modal isOpen={leavePrompt && !!prompt} onClose={() => setLeavePrompt(false)} title={prompt?.title ?? ''}>
        <div className="space-y-4">
          <p className="text-body text-[var(--text-secondary)]">{prompt?.body}</p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="quiet"
              onClick={() => {
                setLeavePrompt(false)
                finish()
              }}
            >
              {LEAVE_IT_FOR_NOW}
            </Button>
            {onOpenLeftovers ? (
              <Button
                variant="primary"
                onClick={() => {
                  setLeavePrompt(false)
                  onOpenLeftovers()
                }}
              >
                {SORT_OUT_THE_REST}
              </Button>
            ) : (
              <Button variant="primary" onClick={() => setLeavePrompt(false)}>
                Keep assigning
              </Button>
            )}
          </div>
        </div>
      </Modal>
    </div>
  )
}

function SaveStatus({ status, pending, errorMsg, onRetry }: { status: string; pending: number; errorMsg: string | null; onRetry: () => void }) {
  if (status === 'error') {
    return (
      <div className="flex items-center justify-between gap-2 text-meta text-[var(--text-danger)]" role="alert">
        <span>Not saved{errorMsg ? ` (${errorMsg})` : ''}. Your taps are kept.</span>
        <Button variant="quiet" size="sm" onClick={onRetry} className="shrink-0">
          Try again
        </Button>
      </div>
    )
  }
  const text = status === 'saving' ? 'Saving…' : pending > 0 ? 'Saving in a moment…' : status === 'saved' ? 'Saved' : '\u00a0'
  return (
    <p className="text-meta text-[var(--text-muted)]" aria-live="polite">
      {text}
    </p>
  )
}

function PersonChip({ pressed, onClick, label, disabled, wide, title, children }: { pressed: boolean; onClick: () => void; label: string; title?: string; disabled?: boolean; wide?: boolean; children: ReactNode }) {
  return (
    <Chip mark selected={pressed} onClick={onClick} disabled={disabled} aria-label={label} title={title} className={`min-h-11 max-w-full break-words text-left ${wide ? 'border-dashed' : ''}`}>
      {children}
    </Chip>
  )
}
