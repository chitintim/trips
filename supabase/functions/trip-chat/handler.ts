// Trip Chat request handler (separated from Deno.serve so the whole turn can be
// tested with a fake database and a canned model stream: no network, no spend).
//
//  - Private thread per person per trip (thread_user_id) once the A1 migrations
//    are applied; before that the legacy shared history is used exactly as before.
//  - The model can only PROPOSE: propose tools write one chat_actions row
//    (service role) and the client executes on Confirm. This function never
//    writes trip data.
//  - SSE events are additive: status, text, action, done, error.
//  - Spend: a whole-turn reservation is taken BEFORE anything is spent (atomic in the database, fail closed) and settled when the
//    turn ends; the real per-call cost goes to ai_usage as each call finishes (migration 20261221100000_ai_budget.sql).
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2'
import { corsHeaders, handleCorsPreflight } from '../_shared/cors.ts'
import { errorResponse, ForbiddenError, HttpError, RateLimitedError } from '../_shared/errors.ts'
import { callerClient, requireTripParticipant, requireUser, serviceClient } from '../_shared/supabaseClients.ts'
import { consumeRateLimit, RATE_LIMITS, refundRateLimitToken } from '../_shared/rateLimit.ts'
import { createMessageStream, MODEL_TRIP_CHAT, type AnthropicMessage, type AnthropicRequestOptions, type AnthropicUsage } from '../_shared/anthropic.ts'
import { estimateCostUsd } from '../_shared/pricing.ts'
import { BudgetTally, logAiUsage, settleAiBudget } from '../_shared/usage.ts'
import { isMissingSchemaError } from '../_shared/todos/snapshot.ts'
import { reserveChatTurn, DAILY_LIMIT_CODE, SPEND_LIMIT_CODE, SpendLimitError } from './spend.ts'
import { localNow } from './localTime.ts'
import { CHAT_EFFORT, MAX_ROUND_RESULT_CHARS, runChatTurn, type ToolOutcome, type ToolUse } from './loop.ts'
import { chatStreamErrorLog, chatStreamErrorPayload } from './streamError.ts'
import { CHAT_OFF_CODE, CHAT_OFF_MESSAGE, decideChat } from './chatSettings.ts'
import { normalizeToolInput } from './toolSchema.ts'
import { tripIsArchived } from '../_shared/tripArchived.ts'
import { buildToolDefs, statusLabelFor, toolFor, toolNames } from './registry.ts'
import { moreActionsOn } from './flags.ts'
import { storedLinkOf, type StoredLink } from './storedLinks.ts'
import { STATIC_SYSTEM, STATIC_SYSTEM_WITHOUT_MORE, tripBlock } from './prompt.ts'
import { stageWords } from './tools/read/index.ts'
import {
  buildContextBlock, tzDisplayName, loadActionOutcomes, loadHistory, loadThreadState, loadTripAndRoster, withHistoryBreakpoint,
} from './context.ts'
import type { ChatActionEnvelope, ToolCtx } from './tools/types.ts'

export const MAX_TOOL_ITERATIONS = 6
const MAX_LENGTH_ORGANIZER = 10000
const MAX_LENGTH_PARTICIPANT = 700
/**
 * One tool result sent to the model (about 2.5k tokens); the round total is capped in loop.ts. Read tools keep themselves under
 * TOOL_RESULT_BUDGET_CHARS (toolBudget.ts) with summary fields first and a `truncated` marker; this limit is only a safety net and
 * never slices: a result over it is replaced by a small valid object saying it was too large.
 */
export const MAX_TOOL_RESULT_CHARS = 9000
/** The whole turn (every model call and tool) must finish within this; the reply is stored either way. */
export const TURN_DEADLINE_MS = 120_000
/** A stored user message with no reply that is younger than this and not marked failed is a turn still running elsewhere. */
export const TURN_IN_FLIGHT_MS = 150_000
const REPLAY_POLL_MS = 1_500
export const TURN_BUSY_CODE = 'turn_in_progress'
export const TURN_BUSY_MESSAGE = "I'm still working on that message. Give it a moment, then try again."

/** The result as the model sees it: the JSON text when it fits, else a small valid object that says so (never a cut string). */
export function boundToolResult(content: unknown): string {
  const text = JSON.stringify(content)
  if (text.length <= MAX_TOOL_RESULT_CHARS) return text
  return JSON.stringify({
    truncated: { reason: 'result_too_large', size: text.length },
    note: 'This result was too large to show, so none of it is shown. Tell the person your answer is incomplete and ask for something narrower (one person, one day, one receipt).',
  })
}
export { MAX_ROUND_RESULT_CHARS }
const PING_MS = 10_000
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Chat is switched off for this trip (site switch or trip switch). HTTP 403 with code `chat_off`. */
class ChatOffError extends ForbiddenError {
  constructor() { super(CHAT_OFF_MESSAGE) }
}

export const ARCHIVED_CHAT_MESSAGE = 'This trip is archived, so it can’t be changed and the assistant is closed for it. An organiser can unarchive it from the trip menu.'

/** The same turn is already being answered by another request. */
class TurnRunningError extends Error {}

export interface ChatDeps {
  callerClient: (req: Request) => SupabaseClient
  serviceClient: () => SupabaseClient
  callModel: (opts: AnthropicRequestOptions) => Promise<Response>
  model: string
  env: (name: string) => string | undefined
  logUsage: typeof logAiUsage
  log: (line: string) => void
  now: () => Date
  /** Test seam: replaces the keepalive timer. */
  pingMs?: number
  /** Test seams: the wait between looks for a reply another request is still writing, and the whole-turn time budget. */
  sleep?: (ms: number) => Promise<void>
  deadlineMs?: number
}

export const realDeps: ChatDeps = {
  callerClient,
  serviceClient,
  callModel: createMessageStream,
  model: MODEL_TRIP_CHAT,
  env: (n) => Deno.env.get(n),
  logUsage: logAiUsage,
  log: (l) => console.log(l),
  now: () => new Date(),
}

export async function handleChat(req: Request, deps: ChatDeps = realDeps): Promise<Response> {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight

  // The turn's time budget counts from the moment the request arrives.
  const arrived = Date.now()
  try {
    const client = deps.callerClient(req)
    const user = await requireUser(client)

    const body = await req.json()
    const tripId: string = body?.tripId
    const message: string = body?.message
    if (!tripId || !message || typeof message !== 'string') throw new HttpError('Missing tripId or message', 400)
    const clientTurnId: string | null = typeof body.turnId === 'string' && UUID_RE.test(body.turnId) ? body.turnId.toLowerCase() : null
    const turnId = clientTurnId ?? crypto.randomUUID()
    const tz: string | null = typeof body.tz === 'string' && body.tz.length <= 64 ? body.tz : null
    const page: string | null = ['today', 'plan', 'money', 'people'].includes(body.page) ? body.page : null

    await requireTripParticipant(client, tripId, user.id)
    const { trip, roster, viewer } = await loadTripAndRoster(client, tripId, user.id)

    // ONE decision per request (site switch + trip switch + env ceiling, chatSettings.ts): chat off is refused here, before any rate-limit token,
    // spend check, model call or message insert; the same decision feeds the tools, the prompt wording, action gating and done.actions_enabled.
    const admin = deps.serviceClient()
    const decision = await decideChat(admin, tripId, trip, deps.env('TRIP_CHAT_ACTIONS'), deps.now())
    // An archived trip is left alone: the assistant takes no turns and proposes nothing for it.
    // (Its own words, not "switched off": the person can unarchive it.) No turn means no tool and no card; frozen balances are refused by the money tools themselves.
    if (await tripIsArchived(admin, tripId)) throw new ForbiddenError(ARCHIVED_CHAT_MESSAGE)
    if (!decision.chat) throw new ChatOffError()

    const maxLength = viewer.canManageTrip ? MAX_LENGTH_ORGANIZER : MAX_LENGTH_PARTICIPANT
    if (message.length > maxLength) throw new HttpError(`That message is too long (${message.length} characters). The most you can send is ${maxLength}.`, 400)

    // Retry of a turn that already finished: answer from the stored reply, no model call, no charge.
    if (clientTurnId) {
      const replay = await replayStoredTurn(client, tripId, user.id, clientTurnId)
      if (replay) return sseResponse(replay)
      // The same turn is still running in another request (the retry came while the first was working): wait for its reply, never run the model twice.
      if (await turnRunningElsewhere(client, tripId, user.id, clientTurnId, deps.now())) {
        return sseResponse(waitForStoredTurn(client, tripId, user.id, clientTurnId, deps))
      }
    }

    // The spend reservation comes FIRST (a refused person has used no rate-limit token), and is always settled: when the stream ends, or here if anything throws before it starts.
    const tally = new BudgetTally()
    let reservation: string | null = await reserveChatTurn(admin, user.id, tripId, viewer.canManageTrip)
    const settleReservation = async () => {
      if (!reservation) return
      const id = reservation
      reservation = null
      await settleAiBudget(admin, id, tally)
    }
    const rateConfig = viewer.canManageTrip ? RATE_LIMITS.chatOrganizer : RATE_LIMITS.chatParticipant
    let tokenTaken = false
    let modelResponded = false
    let userRowStored = false
    // The person's daily message is given back for any failure before the model answered at all (our fault, not theirs).
    const refundToken = async () => {
      if (!tokenTaken || modelResponded) return
      tokenTaken = false
      await refundRateLimitToken(admin, user.id, rateConfig)
    }
    const markTurnFailed = async () => {
      if (!userRowStored || !history_private) return
      try { await admin.from('trip_chat_messages').update({ metadata: { failed: true } }).eq('trip_id', tripId).eq('thread_user_id', user.id).eq('turn_id', turnId).eq('role', 'user') } catch { /* best effort */ }
    }
    let history_private = false
    try {
      await consumeRateLimit(client, rateConfig)
      tokenTaken = true

      const thread = await loadThreadState(client, tripId, user.id)
      const nameById = new Map(roster.map((p) => [p.userId, p.name]))
      const history = await loadHistory(client, tripId, user.id, thread.clearedAt, nameById, turnId)
      history_private = history.private

      const actionsEnabled = decision.actions
      const moreActions = moreActionsOn(deps.env('TRIP_CHAT_MORE_ACTIONS'))
      const local = localNow(deps.now(), tz)
      const now = local.now
      const proposedIds: string[] = []
      const envelopes: ChatActionEnvelope[] = []
      const links: StoredLink[] = []

      // Stream plumbing (the tool context needs `send` for action events).
      const encoder = new TextEncoder()
      let controllerRef!: ReadableStreamDefaultController<Uint8Array>
      let closed = false
      // The person may leave (phone locked, tab closed) while the turn runs. The turn still finishes and stores its reply, so a retry replays it free.
      let disconnected = false
      const send = (obj: unknown) => {
        if (closed || disconnected) return
        try { controllerRef.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`)) } catch { disconnected = true }
      }

      const ctx: ToolCtx = {
        client, admin, tripId, userId: user.id, turnId, trip, roster, me: viewer,
        actionsEnabled, moreActions, today: local.today, now,
        private: history.private, userMessage: message, tzLabel: tz ? 'your local date' : 'UTC', tzName: tzDisplayName(tz),
        proposedThisTurn: { count: 0 },
        emitAction: (a) => {
          envelopes.push(a)
          const link = storedLinkOf(a)
          if (link) links.push(link)
          if (a.requires !== 'link') proposedIds.push(a.id)
          send({ type: 'action', action: a })
        },
        memo: new Map(),
        lastSeenAt: thread.lastSeenAt,
      }

      const outcomes = await loadActionOutcomes(admin, tripId, user.id, history.lastTurnId)
      const contextBlock = await buildContextBlock({ ctx, page, outcomes, frozen: trip.settlement_snapshot != null })

      const conversation: AnthropicMessage[] = [
        ...withHistoryBreakpoint(history.messages),
        { role: 'user', content: [{ type: 'text', text: contextBlock }, { type: 'text', text: message }] },
      ]
      const system = [
        { type: 'text' as const, text: moreActions ? STATIC_SYSTEM : STATIC_SYSTEM_WITHOUT_MORE, cache_control: { type: 'ephemeral' as const } },
        { type: 'text' as const, text: tripBlock(trip, roster, stageWords(trip, ctx.now), ctx.now), cache_control: { type: 'ephemeral' as const } },
      ]
      const tools = buildToolDefs({ actions: actionsEnabled, more: moreActions })

      // Store the user message before calling the AI. A retry of a turn that failed finds it already there and takes it over, so
      // that two retries arriving together cannot both run the model.
      const rowBase = history.private ? { thread_user_id: user.id, turn_id: turnId } : {}
      const earlier = history.private && clientTurnId ? await claimStoredTurn(admin, tripId, user.id, clientTurnId, deps.now()) : 'none'
      if (earlier === 'theirs') throw new TurnRunningError()
      if (earlier === 'mine') userRowStored = true
      const ins = earlier === 'mine' ? { error: null } : await admin.from('trip_chat_messages').insert({ trip_id: tripId, user_id: user.id, role: 'user', content: message, ...rowBase })
      if (!ins.error) userRowStored = true
      else if ((ins.error as { code?: string }).code === '23505') {
        // Lost a race with the same turn in another request: that one answers; this one pays nothing and waits for its reply.
        if (clientTurnId && await turnRunningElsewhere(client, tripId, user.id, clientTurnId, deps.now())) throw new TurnRunningError()
        userRowStored = true // an earlier failed attempt left it: this run answers it
      } else console.error('[trip-chat] could not store the message')

      const totalUsage: AnthropicUsage = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
      const state = { model: deps.model }
      const t0 = Date.now()
      const deadlineAt = arrived + (deps.deadlineMs ?? TURN_DEADLINE_MS)
      let tFirstText: number | null = null

      const executeTool = async (tu: ToolUse): Promise<ToolOutcome> => {
        const tool = toolFor(tu.name, moreActions)
        if (!tool) {
          return { content: `Unknown tool "${tu.name}". Use one of: ${toolNames(moreActions).join(', ')}.`, is_error: true }
        }
        const out = await tool.run(normalizeToolInput(tool.inputSchema, tu.input), ctx)
        return { content: boundToolResult(out.content), ...(out.is_error ? { is_error: true } : {}) }
      }

      const callModel: ChatDeps['callModel'] = async (o) => { const r = await deps.callModel(o); modelResponded = true; return r }
      const runTurn = async (controller: ReadableStreamDefaultController<Uint8Array>) => {
        const ping = setInterval(() => { try { if (!closed && !disconnected) controller.enqueue(encoder.encode(': ping\n\n')) } catch { disconnected = true } }, deps.pingMs ?? PING_MS)
        const sendTimed = (obj: unknown) => {
          if (tFirstText === null && (obj as { type?: string })?.type === 'text') tFirstText = Date.now() - t0
          send(obj)
        }
        try {
          const result = await runChatTurn({
            callModel,
            model: deps.model,
            system,
            tools,
            conversation,
            executeTool,
            send: sendTimed,
            usage: totalUsage,
            state,
            maxIterations: MAX_TOOL_ITERATIONS,
            deadlineAt,
            onToolStart: (tu) => send({ type: 'status', label: statusLabelFor(tu.name) }),
            // One ai_usage row per model call, written the moment the call ends (the daily spend cap reads these rows):
            // a turn that is cut off, errors or is abandoned still has every finished call on the books.
            onCallBilled: (u, model) => { tally.add(u, model); return deps.logUsage({ userId: user.id, tripId, functionName: 'trip-chat', model, usage: u }) },
          })

          let messageId: string | null = null
          const metadata = proposedIds.length || links.length
            ? { ...(proposedIds.length ? { action_ids: proposedIds } : {}), ...(links.length ? { links } : {}) }
            : null
          const saved = await admin.from('trip_chat_messages')
            .insert({ trip_id: tripId, user_id: null, role: 'assistant', content: result.finalText, had_write_actions: proposedIds.length > 0, metadata, ...rowBase })
            .select('id').single()
          if (!saved.error && saved.data) messageId = (saved.data as { id: string }).id

          deps.log(JSON.stringify({
            fn: 'trip-chat', model: state.model, effort: CHAT_EFFORT, iterations: result.iterations, tools: result.toolsUsed,
            input: totalUsage.input_tokens, output: totalUsage.output_tokens,
            cache_read: totalUsage.cache_read_input_tokens ?? 0, cache_write: totalUsage.cache_creation_input_tokens ?? 0,
            cost_usd: estimateCostUsd(totalUsage, state.model), actions_proposed: proposedIds.length,
            actions_enabled: actionsEnabled, more_actions: moreActions, settings_source: decision.source, ...(decision.fallback ? { settings_fallback: decision.fallback } : {}), ms_first_text: tFirstText, ms_total: Date.now() - t0,
            ...(disconnected ? { client_gone: true } : {}),
          }))

          send({
            type: 'done',
            message: result.finalText,
            message_id: messageId,
            turn_id: turnId,
            actions: proposedIds,
            actions_summary: [],
            actions_enabled: actionsEnabled,
            more_actions_enabled: actionsEnabled && moreActions,
          })
        } catch (streamError) {
          console.error('[trip-chat] stream error:', chatStreamErrorLog(streamError))
          await markTurnFailed()
          await refundToken()
          send(chatStreamErrorPayload(streamError))
        } finally {
          clearInterval(ping)
          // Close the reservation (the real cost is already in ai_usage, one row per finished call) before the stream ends. Runs once, also after a disconnect.
          await settleReservation()
          closed = true
          try { controller.close() } catch { /* already closed or cancelled */ }
        }
      }
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controllerRef = controller
          // The work is kept alive past a closed connection where the runtime allows it (Supabase edge: EdgeRuntime.waitUntil).
          const work = runTurn(controller)
          try { (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime?.waitUntil?.(work) } catch { /* not on the edge runtime */ }
          return work
        },
        cancel() { disconnected = true },
      })
      return sseResponse(stream)
    } catch (e) {
      await settleReservation()
      await markTurnFailed()
      await refundToken()
      // Raced with the first request while both were starting: wait for its reply, like the early check does.
      if (e instanceof TurnRunningError && clientTurnId) return sseResponse(waitForStoredTurn(client, tripId, user.id, clientTurnId, deps))
      throw e
    }
  } catch (error) {
    if (error instanceof ChatOffError) {
      console.error('[error]', 403, CHAT_OFF_CODE)
      return new Response(JSON.stringify({ success: false, error: error.message, code: CHAT_OFF_CODE }), {
        status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }
    if (error instanceof SpendLimitError || error instanceof RateLimitedError) {
      const code = error instanceof SpendLimitError ? SPEND_LIMIT_CODE : DAILY_LIMIT_CODE
      console.error('[error]', 429, code)
      return new Response(JSON.stringify({ success: false, error: error.message, code }), {
        status: (error as HttpError).status, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }
    return errorResponse(error)
  }
}

function sseResponse(body: ReadableStream<Uint8Array>): Response {
  return new Response(body, {
    headers: { ...corsHeaders, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive' },
  })
}

function storedTurnEvents(row: { id: string; content: string }, actions: ChatActionEnvelope[], turnId: string): unknown[] {
  return [
    { type: 'text', text: row.content },
    ...actions.map((a) => ({ type: 'action', action: a })),
    { type: 'done', message: row.content, message_id: row.id, turn_id: turnId, actions: actions.map((a) => a.id), actions_summary: [], replayed: true },
  ]
}

/** The stored reply of a turn and its cards as stream events, or null when there is none yet. */
async function loadStoredTurn(client: SupabaseClient, tripId: string, userId: string, turnId: string): Promise<unknown[] | null> {
  const { data, error } = await client.from('trip_chat_messages').select('id, content')
    .eq('trip_id', tripId).eq('thread_user_id', userId).eq('turn_id', turnId).eq('role', 'assistant').maybeSingle()
  if (error || !data) return null
  const row = data as { id: string; content: string }
  const acts = await client.from('chat_actions').select('id, kind, params, preview, basis, requires, status, expires_at, turn_id')
    .eq('trip_id', tripId).eq('user_id', userId).eq('turn_id', turnId).order('created_at')
  const actions = isMissingSchemaError(acts.error) || !acts.data ? [] : (acts.data as ChatActionEnvelope[])
  return storedTurnEvents(row, actions, turnId)
}

/** If this turn already has a stored reply, a stream that replays it (text, its actions, done). Null otherwise. */
async function replayStoredTurn(client: SupabaseClient, tripId: string, userId: string, turnId: string): Promise<ReadableStream<Uint8Array> | null> {
  const events = await loadStoredTurn(client, tripId, userId, turnId)
  if (!events) return null
  const encoder = new TextEncoder()
  return new ReadableStream({
    start(c) {
      for (const e of events) c.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`))
      c.close()
    },
  })
}

/** True when this turn's message is stored, has no reply, is recent and was not marked failed: another request is still answering it. */
async function turnRunningElsewhere(client: SupabaseClient, tripId: string, userId: string, turnId: string, now: Date): Promise<boolean> {
  const { data, error } = await client.from('trip_chat_messages').select('created_at, metadata')
    .eq('trip_id', tripId).eq('thread_user_id', userId).eq('turn_id', turnId).eq('role', 'user').maybeSingle()
  if (error || !data) return false
  return stillRunning(data as StoredUserRow, now)
}

interface StoredUserRow { id?: string; created_at?: string; metadata?: { failed?: boolean; retry_at?: string } | null }

function stillRunning(row: StoredUserRow, now: Date): boolean {
  if (row.metadata?.failed) return false
  const started = row.metadata?.retry_at ?? row.created_at ?? 0
  return now.getTime() - new Date(started).getTime() < TURN_IN_FLIGHT_MS
}

/**
 * The stored message of a turn that is being sent again. 'mine': it failed or was abandoned and this request has taken it
 * over (compare-and-set, so only one retry can). 'theirs': another request has it. 'none': there is no such message.
 */
async function claimStoredTurn(admin: SupabaseClient, tripId: string, userId: string, turnId: string, now: Date): Promise<'mine' | 'theirs' | 'none'> {
  const { data, error } = await admin.from('trip_chat_messages').select('id, created_at, metadata')
    .eq('trip_id', tripId).eq('thread_user_id', userId).eq('turn_id', turnId).eq('role', 'user').maybeSingle()
  if (error || !data) return 'none'
  const row = data as StoredUserRow
  if (stillRunning(row, now)) return 'theirs'
  let claim = admin.from('trip_chat_messages').update({ metadata: { retry_at: now.toISOString() } }).eq('id', row.id!)
  claim = row.metadata?.failed ? claim.eq('metadata->>failed', 'true') : row.metadata?.retry_at ? claim.eq('metadata->>retry_at', row.metadata.retry_at) : claim.is('metadata', null)
  const won = await claim.select('id')
  return !won.error && (won.data as unknown[] | null)?.length ? 'mine' : 'theirs'
}

/**
 * A stream for a retry that arrived while the first request is still working: keepalives while it looks for the stored reply every
 * 1.5 s, then the replay. If no reply appears within the turn time budget the person gets a plain "still working" error to retry on.
 */
function waitForStoredTurn(client: SupabaseClient, tripId: string, userId: string, turnId: string, deps: ChatDeps): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  let cancelled = false
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const until = Date.now() + (deps.deadlineMs ?? TURN_DEADLINE_MS)
  return new ReadableStream({
    async start(c) {
      const put = (e: unknown) => { try { c.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`)) } catch { cancelled = true } }
      try {
        for (;;) {
          const events = await loadStoredTurn(client, tripId, userId, turnId)
          if (events) { for (const e of events) put(e); break }
          if (cancelled || Date.now() >= until) { put({ type: 'error', error: TURN_BUSY_MESSAGE, code: TURN_BUSY_CODE }); break }
          try { c.enqueue(encoder.encode(': ping\n\n')) } catch { cancelled = true; break }
          await sleep(REPLAY_POLL_MS)
        }
      } finally {
        try { c.close() } catch { /* already closed */ }
      }
    },
    cancel() { cancelled = true },
  })
}
