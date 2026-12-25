import type { QueryClient } from '@tanstack/react-query'
import { reportError } from '../../../lib/reportError'
import { describeWriteError, refreshAfterRefusal } from '../../../lib/writeRefusals'
import { ARCHIVED_REFUSAL } from '../../trip-lifecycle/lib/tripWritable'
import { moduleFor } from '../actions'
import { ALREADY_RECORDED, CONFIRMED_EXISTING, SECOND_SAVED } from '../actions/recordPayment'
import { rsvpDoneText } from '../actions/rsvp'
import type { DuplicateChoice, ExecCtx, LiveData } from '../actions/types'
import { duplicateOf, type AskedDuplicate } from '../../../lib/queries/useRecordPayment'
import { ACTIONS_OFF_MESSAGE, ChatRpcError, type ChatRpc } from './chatApi'
import type { ChatActionEnvelope } from './payload'

/** How long after finishing a self-only action the Undo stays offered. */
export const UNDO_WINDOW_MS = 10 * 60 * 1000

export type ConfirmOutcome =
  | { kind: 'done'; result: Record<string, unknown>; doneText: string; action: ChatActionEnvelope | null }
  /** A second tap (or this device already running it): nothing was started. */
  | { kind: 'busy' }
  | { kind: 'already_started'; action: ChatActionEnvelope | null }
  | { kind: 'not_proposed'; action: ChatActionEnvelope | null }
  | { kind: 'expired'; action: ChatActionEnvelope | null }
  | { kind: 'stale'; reason: string }
  /** It seems to be on record already: nothing was written and the action stays open until the person answers (`resolveDuplicate`). `message`: their answer did not go through. */
  | { kind: 'duplicate'; existing: AskedDuplicate; message?: string }
  | { kind: 'invalid' }
  | { kind: 'failed'; message: string; action: ChatActionEnvelope | null }
  /** The bookkeeping call failed before anything ran (cap reached, signed out, not deployed): nothing was changed. */
  | { kind: 'blocked'; message: string }
  /** The server says assistant changes are switched off for this trip: final, nothing was changed, no retry. */
  | { kind: 'actions_off'; message: string }

export const INVALID_MESSAGE = "I can't show this suggestion properly, so it can't be run from here."
export const GENERIC_FAILURE = "That didn't go through. Please check the screen and try again."
export const MONEY_UNREAD = "Couldn't check what's owed. Check your connection and try again."

/** Taps in flight on this device, by action id: a double tap never starts the work twice, even before the server answers. */
const inFlight = new Set<string>()
export function __resetInFlightForTests(): void {
  inFlight.clear()
}

/** Plain wording for whatever a shared write function threw. */
export function failureMessage(err: unknown): string {
  const text = describeWriteError(err)
  if (!text) return GENERIC_FAILURE
  // describeWriteError has already replaced anything that was not written for a person.
  const code = (err as { code?: unknown } | null)?.code
  if (code === '42501' && !/permission|allowed|organi[sz]er/i.test(text)) return "You don't have permission to do that."
  return text
}

export interface ConfirmDeps {
  rpc: ChatRpc
  ctx: ExecCtx
}

/**
 * Confirm one proposed action. Nothing runs without this being called from a tap.
 *   re-check against fresh live data -> begin_chat_action (atomic proposed->executing) -> the shared write
 *   function (the SAME one the screen uses) -> finish_chat_action -> refresh the same query keys the screen would.
 */
export async function confirmAction(action: ChatActionEnvelope, { rpc, ctx }: ConfirmDeps): Promise<ConfirmOutcome> {
  const mod = moduleFor(action.kind)
  if (!mod || action.requires === 'link') return { kind: 'invalid' }
  if (inFlight.has(action.id)) return { kind: 'busy' }
  inFlight.add(action.id)
  try {
    if (!mod.validate(action.params)) return { kind: 'invalid' }

    // Look at the true state first: a suggestion is only valid for the data it was made against.
    await ctx.refresh().catch(() => undefined)
    const now = ctx.live()
    const stale = now.archived ? ARCHIVED_REFUSAL : mod.recheck(action, now)
    if (stale) return { kind: 'stale', reason: stale }
    if (mod.waits?.(action, now)) return { kind: 'blocked', message: MONEY_UNREAD }

    let started
    try {
      started = await rpc.begin(action.id)
    } catch (err) {
      if (err instanceof ChatRpcError && err.hint === 'actions_off') return { kind: 'actions_off', message: ACTIONS_OFF_MESSAGE }
      return { kind: 'blocked', message: err instanceof ChatRpcError ? err.message : GENERIC_FAILURE }
    }
    if (!started.started) {
      if (started.reason === 'expired') return { kind: 'expired', action: started.action }
      if (started.reason === 'not_proposed') return { kind: 'not_proposed', action: started.action }
      return { kind: 'already_started', action: started.action }
    }

    // The device's clock may be wrong: look once more with the time the server gave this start, before anything is written.
    const startedAt = Date.parse(started.action?.started_at ?? '')
    if (mod.recheckOnServerTime && Number.isFinite(startedAt)) {
      const message = mod.recheck(action, { ...ctx.live(), now: new Date(startedAt) })
      if (message) {
        let finished = null
        try {
          finished = (await rpc.finish(action.id, false, null, message.slice(0, 500))).action
        } catch {
          /* as below */
        }
        return { kind: 'failed', message, action: finished }
      }
    }

    let outcome
    try {
      outcome = await mod.execute(action, ctx)
    } catch (err) {
      const existing = duplicateOf(err)
      if (existing && mod.resolveDuplicate) return { kind: 'duplicate', existing }
      const message = failureMessage(err)
      reportError(err, action.kind === 'add_expense' ? 'createExpense' : `chat:${action.kind}`) // these writes no longer go through a mutation, so the global error reporter would never see them
      refreshAfterRefusal(ctx.queryClient as QueryClient, ctx.tripId, err)
      mod.invalidate(ctx) // a half-done write must not leave the screen stale
      let finished = null
      try {
        finished = (await rpc.finish(action.id, false, null, message.slice(0, 500))).action
      } catch {
        /* the card still shows the failure; the row stays "executing" and offers Check */
      }
      return { kind: 'failed', message, action: finished }
    }

    mod.invalidate(ctx)
    let finishedAction: ChatActionEnvelope | null = null
    try {
      finishedAction = (await rpc.finish(action.id, true, outcome.result)).action
    } catch {
      /* the write happened; only the bookkeeping failed. Report success. */
    }
    return { kind: 'done', result: outcome.result, doneText: outcome.doneText, action: finishedAction }
  } finally {
    inFlight.delete(action.id)
  }
}

/** The person's answer to "already recorded": then, and only then, is anything written, and the action is closed. */
export async function resolveDuplicate(action: ChatActionEnvelope, choice: DuplicateChoice, existing: AskedDuplicate, { rpc, ctx }: ConfirmDeps): Promise<ConfirmOutcome> {
  const mod = moduleFor(action.kind)
  if (!mod?.resolveDuplicate) return { kind: 'invalid' }
  if (inFlight.has(action.id)) return { kind: 'busy' }
  inFlight.add(action.id)
  try {
    await ctx.refresh().catch(() => undefined)
    if (ctx.live().archived) return { kind: 'duplicate', existing, message: ARCHIVED_REFUSAL }
    // "it's the same one" writes nothing about paying; anything else does
    if (choice !== 'same' && mod.waits?.(action, ctx.live())) return { kind: 'duplicate', existing, message: MONEY_UNREAD }
    let outcome
    try {
      outcome = await mod.resolveDuplicate(action, ctx, choice, existing)
    } catch (err) {
      // not failures: the question changes to say what the person has to know before anything is written
      const again = duplicateOf(err)
      if (again) return { kind: 'duplicate', existing: again }
      if ((err as { gone?: boolean }).gone) return { kind: 'duplicate', existing: { ...existing, gone: true } }
      if ((err as { overDebt?: boolean }).overDebt) return { kind: 'duplicate', existing: { ...existing, over: true }, message: (err as Error).message }
      reportError(err, `chat:${action.kind}`)
      mod.invalidate(ctx)
      return { kind: 'duplicate', existing, message: failureMessage(err) }
    }
    mod.invalidate(ctx)
    let finishedAction: ChatActionEnvelope | null = null
    try {
      finishedAction = (await rpc.finish(action.id, true, outcome.result)).action
    } catch {
      /* the write happened (or none was wanted); only the bookkeeping failed */
    }
    return { kind: 'done', result: outcome.result, doneText: outcome.doneText, action: finishedAction }
  } finally {
    inFlight.delete(action.id)
  }
}

export interface DismissOutcome {
  ok: boolean
  action: ChatActionEnvelope | null
  message?: string
}

export async function dismissAction(action: ChatActionEnvelope, rpc: ChatRpc): Promise<DismissOutcome> {
  try {
    const r = await rpc.dismiss(action.id)
    return { ok: r.dismissed, action: r.action }
  } catch (err) {
    return { ok: false, action: null, message: err instanceof ChatRpcError ? err.message : GENERIC_FAILURE }
  }
}

/** Undo is offered for 10 minutes after a self-only action finished, on kinds that can be reversed. */
export function canUndo(action: ChatActionEnvelope, nowMs: number, live?: LiveData | null): boolean {
  const mod = moduleFor(action.kind)
  if (!mod?.undo || action.status !== 'done' || (action.requires !== 'tap' && !mod.undoInReview) || !action.finished_at) return false
  if (wasUndone(action) || live?.archived) return false
  const t = Date.parse(action.finished_at)
  if (!Number.isFinite(t) || nowMs - t > UNDO_WINDOW_MS) return false
  // Only while what the action wrote is still as it left it.
  if (live && mod.undoBlocked && mod.undoBlocked(action, live)) return false
  return true
}

/** The server row says it was undone (any device). */
export function wasUndone(action: ChatActionEnvelope): boolean {
  return typeof action.result?.undone_at === 'string'
}

export async function undoAction(action: ChatActionEnvelope, ctx: ExecCtx, rpc?: ChatRpc): Promise<{ ok: true } | { ok: false; message: string }> {
  const mod = moduleFor(action.kind)
  if (!mod?.undo) return { ok: false, message: 'This one can only be changed from its own screen.' }
  try {
    // Look again first: if anyone changed what this wrote, leave it alone.
    await ctx.refresh().catch(() => undefined)
    const now = ctx.live()
    const blocked = now.archived ? ARCHIVED_REFUSAL : mod.undoBlocked?.(action, now)
    if (blocked) return { ok: false, message: blocked }
    await mod.undo(action, ctx)
    mod.invalidate(ctx)
    void rpc?.markUndone?.(action.id)
    return { ok: true }
  } catch (err) {
    mod.invalidate(ctx)
    return { ok: false, message: failureMessage(err) }
  }
}

/** Stuck in "executing" (the tab closed mid-write): offered "It went through / It didn't". */
export const STUCK_AFTER_MS = 2 * 60 * 1000
export function isStuck(action: ChatActionEnvelope, nowMs: number): boolean {
  if (action.status !== 'executing') return false
  const t = Date.parse(action.started_at ?? action.created_at ?? '')
  return Number.isFinite(t) && nowMs - t > STUCK_AFTER_MS
}

const STUCK_WHERE: Record<string, string> = {
  add_expense: 'the Money tab',
  add_todo: 'your to-dos',
  tick_todo: 'your to-dos',
  answer: 'the question',
  suggest_option: 'the Plan tab',
  create_question: 'the Plan tab',
  add_option: 'the Plan tab',
  set_travel: 'your travel',
  add_plan_item: 'the Plan tab',
  claim_items: 'the receipt',
  not_there: 'the receipt',
  rsvp: 'your reply on People',
  record_payment: 'Settle up',
  edit_todo: 'your to-dos',
}
/** "It went through": close the stuck row as done (the person saw it on the screen). Reconciled, never re-run. */
export async function resolveStuck(action: ChatActionEnvelope, wentThrough: boolean, rpc: ChatRpc, ctx?: ExecCtx): Promise<ChatActionEnvelope | null> {
  const found = wentThrough && ctx ? await moduleFor(action.kind)?.wentThrough?.(action, ctx) : undefined
  const r = wentThrough
    ? await rpc.finish(action.id, true, { ...(action.result ?? {}), ...found, confirmed_by_person: true })
    : await rpc.finish(action.id, false, null, "You told me this didn't go through. Ask again if you still want it.")
  return r.action
}

/** The wording for a card stuck at "executing". Never offers a retry: a money action must be looked for first. */
export function stuckMessage(kind: string): string {
  return `This didn't finish — check ${STUCK_WHERE[kind] ?? 'the app'} before trying again.`
}

const TICK_DONE: Record<string, string> = { tick: 'Ticked off.', untick: 'Marked as not done.', claim: "It's yours.", give_back: 'Given back.' }
/**
 * The outcome line of a finished card ("Added to your to-dos."), derived from the stored row so a reloaded card
 * reads the same as it did live. Must match the `doneText` each executor returns (see confirmFlow.test).
 */
export function outcomeLine(action: ChatActionEnvelope): string | null {
  if (action.status !== 'done') return null
  switch (action.kind) {
    case 'add_todo':
      return 'Added to your to-dos.'
    case 'tick_todo':
      return TICK_DONE[String(action.params.op)] ?? null
    case 'answer':
      return 'Your answer is recorded.'
    case 'add_expense':
      return 'Expense added.'
    case 'suggest_option':
      return action.params.idea ? 'Added to Ideas.' : 'Suggestion added.'
    case 'create_question':
      return 'Question added to the plan.'
    case 'add_option':
      return 'Option added.'
    case 'set_travel':
      return 'Travel saved.'
    case 'add_plan_item':
      return 'Added to the plan.'
    case 'claim_items':
      return 'Saved what you had.'
    case 'not_there':
      return "You've said you weren't there."
    case 'rsvp':
      return rsvpDoneText(action)
    case 'record_payment':
      return action.result?.second === true ? SECOND_SAVED : action.result?.confirmed_existing === true ? CONFIRMED_EXISTING : action.result?.replayed === true ? ALREADY_RECORDED : 'Payment recorded.'
    case 'edit_todo':
      return 'To-do updated.'
    default:
      return null
  }
}

const TERMINAL = new Set(['done', 'failed', 'dismissed', 'expired', 'edited_elsewhere'])
/** Combine a known envelope with a newer-looking one: an older snapshot (proposed / executing) never overwrites a finished card. */
export function mergeAction(prev: ChatActionEnvelope | undefined, incoming: ChatActionEnvelope): ChatActionEnvelope {
  if (!prev) return incoming
  if (TERMINAL.has(prev.status) && (incoming.status === 'proposed' || incoming.status === 'executing')) return prev
  if (prev.status === 'executing' && incoming.status === 'proposed') return prev
  return incoming
}

export type CardPhase = 'proposed' | 'running' | 'done' | 'failed' | 'dismissed' | 'expired' | 'edited' | 'stuck' | 'working_elsewhere' | 'stale' | 'blocked' | 'actions_off' | 'checking'

/** What the card shows, from the stored status plus this device's transient state. Pure. */
export function cardPhase(action: ChatActionEnvelope, local: { running: boolean; stale: string | null; blocked?: string | null; actionsOff?: boolean }, nowMs: number): CardPhase {
  if (local.running) return 'running'
  switch (action.status) {
    case 'done':
      return 'done'
    case 'failed':
      return 'failed'
    case 'dismissed':
      return 'dismissed'
    case 'edited_elsewhere':
      return 'edited'
    case 'expired':
      return 'expired'
    case 'executing':
      return isStuck(action, nowMs) ? 'stuck' : 'working_elsewhere'
    case 'proposed': {
      if (action.expires_at && Date.parse(action.expires_at) <= nowMs) return 'expired'
      if (local.actionsOff) return 'actions_off'
      if (local.stale) return 'stale'
      return local.blocked ? 'blocked' : 'proposed'
    }
  }
}

export type { LiveData }
