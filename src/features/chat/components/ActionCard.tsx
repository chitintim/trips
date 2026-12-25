import { useMemo, useRef, useState } from 'react'
import { ARCHIVED_REFUSAL } from '../../trip-lifecycle/lib/tripWritable'
import { moduleFor } from '../actions'
import { withOrigins } from '../actions/common'
import type { ExecCtx, LiveData } from '../actions/types'
import { ACTIONS_OFF_MESSAGE, type ChatRpc } from '../lib/chatApi'
import { canUndo, cardPhase, confirmAction, dismissAction, outcomeLine, resolveDuplicate, resolveStuck, stuckMessage, undoAction, wasUndone, INVALID_MESSAGE, type ConfirmOutcome } from '../lib/confirmFlow'
import type { DuplicateChoice } from '../actions/types'
import type { AskedDuplicate } from '../../../lib/queries/useRecordPayment'
import { DuplicatePaymentQuestion } from '../../expenses/settle-up/DuplicatePaymentQuestion'
import type { ChatActionEnvelope } from '../lib/payload'
import { ActionCardView } from './ActionCardView'
import { personName } from '../actions/common'
import { Skeleton } from '../../../components/ui'
import { MoneyUnread } from '../../expenses/components/MoneyUnread'
import { NOT_ON_RECORD } from '../actions/recordPayment'
import { PAYMENT_CHECK_FAILED } from '../../expenses/settle-up/recordPaymentLogic'

const UNDONE_KEY = 'trips-chat-undone'

function readUndone(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(UNDONE_KEY) ?? '[]') as string[])
  } catch {
    return new Set()
  }
}
function rememberUndone(id: string): void {
  try {
    const s = readUndone()
    s.add(id)
    localStorage.setItem(UNDONE_KEY, JSON.stringify([...s].slice(-200)))
  } catch {
    /* per-device convenience only */
  }
}

// The open "already recorded" questions, kept on the device so that closing the chat does not lose one. Nothing is written while one is open.
const ASKING_KEY = 'trips-chat-asking'
function readAsking(): Record<string, AskedDuplicate> {
  try {
    return JSON.parse(localStorage.getItem(ASKING_KEY) ?? '{}') as Record<string, AskedDuplicate>
  } catch {
    return {}
  }
}
function rememberAsking(id: string, existing: AskedDuplicate | null): void {
  try {
    const all = readAsking()
    if (existing) all[id] = existing
    else delete all[id]
    localStorage.setItem(ASKING_KEY, JSON.stringify(Object.fromEntries(Object.entries(all).slice(-20))))
  } catch {
    /* per-device convenience only */
  }
}

export interface ActionRuntime {
  rpc: ChatRpc
  /** A fresh execution context (live data is re-read from the cache each time). */
  makeCtx: () => ExecCtx
  /** Called with the newest known envelope after any step. */
  onUpdate: (action: ChatActionEnvelope) => void
  /** Re-read my actions from the server. */
  recheckServer: () => Promise<void>
  /** Put a new request in the chat box for the person to send ("Ask again" on a card that went stale). */
  askAgain?: (text: string) => void
  /** True while the chat availability says assistant changes are off for this trip. */
  actionsOff?: boolean
  /** Re-read the chat availability (after the server refused a confirm because actions are off). */
  refreshAvailability?: () => void
}

/** Connected card: re-checks itself against live data as it changes, and runs Confirm / Not now / Undo. */
export function ActionCard({ action, live, runtime, primary = true }: { action: ChatActionEnvelope; live: LiveData | null; runtime: ActionRuntime; primary?: boolean }) {
  const mod = moduleFor(action.kind)
  const [running, setRunning] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [staleNow, setStaleNow] = useState<string | null>(null)
  const [doneText, setDoneText] = useState<string | null>(null)
  const [undoing, setUndoing] = useState(false)
  const [undoneHere, setUndone] = useState(() => readUndone().has(action.id))
  const [blocked, setBlocked] = useState<string | null>(null)
  const [offHere, setOffHere] = useState(false)
  const undone = undoneHere || wasUndone(action)
  const [asking, setAsking] = useState<AskedDuplicate | null>(() => readAsking()[action.id] ?? null)
  const [askError, setAskError] = useState<string | null>(null)
  const ask = (existing: AskedDuplicate | null, error: string | null = null) => {
    rememberAsking(action.id, existing)
    setAsking(existing)
    setAskError(error)
  }
  const tapped = useRef(false)

  const invalid = !mod || !mod.validate(action.params)
  const view = useMemo(() => (mod && live && !invalid ? withOrigins(mod.view(action, live), action.preview) : null), [mod, live, action, invalid])
  const liveStale = useMemo(() => (mod && live && !invalid && action.status === 'proposed' ? mod.recheck(action, live) : null), [mod, live, action, invalid])
  const stale = staleNow ?? liveStale

  if (!mod || !live) return null
  const unread = live.moneyUnread
  const checking = !invalid && mod.waits?.(action, live) ? (unread ? <MoneyUnread carriedFailed={unread.carriedFailed} onRetry={unread.retry} /> : <Skeleton variant="text" lines={1} />) : undefined
  const nowMs = Date.now()
  const phase = cardPhase(action, { running, stale, blocked, actionsOff: offHere || runtime.actionsOff === true }, nowMs)
  if (action.requires === 'link') return null

  const fallback: ChatActionEnvelope = action
  const patch = (status: ChatActionEnvelope['status'], extra: Partial<ChatActionEnvelope> = {}): ChatActionEnvelope => ({ ...fallback, status, ...extra })

  const handle = (out: ConfirmOutcome) => {
    switch (out.kind) {
      case 'done':
        ask(null)
        setDoneText(out.doneText)
        runtime.onUpdate(out.action && out.action.status === 'done' ? out.action : patch('done', { result: out.result, finished_at: new Date().toISOString() }))
        break
      case 'duplicate':
        ask(out.existing, out.message ?? null)
        break
      case 'busy':
        break
      case 'stale':
        setStaleNow(out.reason)
        break
      case 'invalid':
        setBlocked(INVALID_MESSAGE)
        break
      case 'blocked':
        setBlocked(out.message)
        break
      case 'actions_off':
        setOffHere(true)
        runtime.refreshAvailability?.()
        break
      case 'failed':
        setMessage(out.message)
        runtime.onUpdate(out.action ?? patch('failed', { error: out.message }))
        break
      case 'expired':
        runtime.onUpdate(out.action ?? patch('expired'))
        break
      case 'not_proposed':
      case 'already_started':
        runtime.onUpdate(out.action ?? patch('executing'))
        void runtime.recheckServer()
        break
    }
  }

  const onConfirm = async () => {
    if (tapped.current || running) return // double tap: the first one is already running
    tapped.current = true
    setRunning(true)
    setMessage(null)
    setBlocked(null)
    try {
      handle(await confirmAction(action, { rpc: runtime.rpc, ctx: runtime.makeCtx() }))
    } finally {
      tapped.current = false
      setRunning(false)
    }
  }

  const onAnswer = async (choice: DuplicateChoice) => {
    if (tapped.current || !asking) return
    tapped.current = true
    setRunning(true)
    setAskError(null)
    try {
      handle(await resolveDuplicate(action, choice, asking, { rpc: runtime.rpc, ctx: runtime.makeCtx() }))
    } finally {
      tapped.current = false
      setRunning(false)
    }
  }

  // "Not now" once the other payment has been removed: close the card with nothing written
  const onLeaveUnrecorded = async () => {
    if (tapped.current) return
    tapped.current = true
    setRunning(true)
    const note = 'Nothing was recorded.'
    try {
      const r = await runtime.rpc.finish(action.id, false, null, note)
      ask(null)
      runtime.onUpdate(r.action ?? patch('failed', { error: note }))
    } catch {
      setAskError("That didn't save. Please try again.")
    }
    tapped.current = false
    setRunning(false)
  }

  // only while the action is still open (another device may have closed it)
  const question =
    asking && (action.status === 'proposed' || action.status === 'executing') ? (
      <DuplicatePaymentQuestion
        existing={asking}
        viewerId={live.userId}
        receiverName={action.params.direction === 'i_paid' ? personName(live, String(action.params.other_user_id)) : null}
        busy={running}
        error={askError}
        onSame={() => void onAnswer('same')}
        onAnyway={() => void onAnswer(asking.gone ? 'record' : 'anyway')}
        onNotNow={() => void onLeaveUnrecorded()}
        primary={primary}
      />
    ) : undefined

  const onDismiss = async () => {
    setRunning(true)
    setBlocked(null)
    if (phase === 'stuck') {
      // It started but never finished: close the row as "didn't finish" (never run again from here) so it stops counting.
      const note = stuckMessage(action.kind)
      try {
        const r = await runtime.rpc.finish(action.id, false, null, note)
        runtime.onUpdate(r.action ?? patch('failed', { error: note }))
      } catch {
        runtime.onUpdate(patch('failed', { error: note }))
      }
      setRunning(false)
      return
    }
    const out = await dismissAction(action, runtime.rpc)
    setRunning(false)
    if (out.ok) runtime.onUpdate(out.action ?? patch('dismissed'))
    else if (out.action) runtime.onUpdate(out.action)
    else setBlocked(out.message ?? "That didn't work. Please try again.")
  }

  const onStuckAnswer = async (wentThrough: boolean) => {
    setRunning(true)
    setMessage(null)
    try {
      const updated = await resolveStuck(action, wentThrough, runtime.rpc, runtime.makeCtx())
      runtime.onUpdate(updated ?? patch(wentThrough ? 'done' : 'failed', wentThrough ? { finished_at: new Date().toISOString() } : { error: stuckMessage(action.kind) }))
    } catch (err) {
      // why it cannot be closed as done, or that the answer did not save
      const why = err instanceof Error && (err.message === NOT_ON_RECORD || err.message === PAYMENT_CHECK_FAILED) ? err.message : null // raw-error-ok: only our two sentences get through
      setMessage(why ?? "That didn't save. Please try again.")
    }
    setRunning(false)
  }

  const onUndo = async () => {
    setUndoing(true)
    const out = await undoAction(action, runtime.makeCtx(), runtime.rpc)
    setUndoing(false)
    if (out.ok) {
      rememberUndone(action.id)
      setUndone(true)
    } else {
      setMessage(out.message)
    }
  }

  if (!view) {
    return (
      <div className="rounded-card border border-[var(--border-default)] p-4 text-body text-[var(--text-muted)]" data-testid="action-card" data-phase="invalid">
        {INVALID_MESSAGE}
      </div>
    )
  }

  return (
    <ActionCardView
      view={view}
      primary={primary}
      tier={action.requires === 'tap' ? 'tap' : 'review'}
      phase={phase}
      message={phase === 'stale' ? stale : phase === 'actions_off' ? ACTIONS_OFF_MESSAGE : phase === 'blocked' ? blocked : phase === 'stuck' ? message ?? stuckMessage(action.kind) : message ?? action.error}
      doneText={doneText ?? outcomeLine(action)}
      invalid={invalid}
      showUndo={canUndo(action, nowMs, live)}
      undoing={undoing}
      undone={undone}
      onConfirm={() => void onConfirm()}
      onDismiss={() => void onDismiss()}
      onUndo={() => void onUndo()}
      onWentThrough={phase === 'stuck' ? () => void onStuckAnswer(true) : undefined}
      onDidNot={phase === 'stuck' ? () => void onStuckAnswer(false) : undefined}
      onAskAgain={runtime.askAgain ? () => runtime.askAgain?.(view.line) : undefined}
      readOnlyReason={live.archived ? ARCHIVED_REFUSAL : undefined}
      question={question}
      checking={checking}
    />
  )
}
