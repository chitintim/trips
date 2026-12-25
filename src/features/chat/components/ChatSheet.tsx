import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Banner, Button, Chip, IconButton, Modal, TextArea, UserAvatar } from '../../../components/ui'
import { useAuth } from '../../../hooks/useAuth'
import { useTripPermissions } from '../../../hooks/useTripPermissions'
import { queryKeys } from '../../../lib/queries/queryKeys'
import { friendlyMessage } from '../../../lib/errors/friendlyError'
import { useChatMessages, type ChatMessage } from '../../../lib/queries/useChat'
import { useProposals } from '../../../lib/queries/useProposals'
import { useParticipants } from '../../../lib/queries/useTrip'
import { useTripActivityLog } from '../../organizer/lib/activity'
import { defaultDeps } from '../actions/deps'
import type { ExecCtx } from '../actions/types'
import { chatActionsKey, chatThreadKey, makeChatRpc, markChatSeen, startNewChat, useChatActions, useChatThreadInfo } from '../lib/chatApi'
import { CHAT_OFF_MESSAGE } from '../lib/chatSettings'
import { useChatAvailability } from '../lib/useChatSettings'
import { chipsFor, spaceFor, type ChatChip } from '../lib/chips'
import { mergeAction } from '../lib/confirmFlow'
import { ownPendingProposals } from '../lib/ownProposals'
import { MONEY_KINDS, readLive, refreshLive, useChatLive } from '../lib/live'
import { dedupeLinkCards, detachedActions, resolveLink, storedLinks, withoutLinkCards } from '../lib/linkTargets'
import { ChatMarkdown } from '../lib/markdown'
import type { ChatActionEnvelope } from '../lib/payload'
import { ChatOffError, ChatQuotaError, isAbortError, streamChatMessage } from '../lib/streamChat'
import { statusLine } from '../lib/turnStatus'
import { useRevealedText } from '../lib/useRevealedText'
import { ActionCard, type ActionRuntime } from './ActionCard'
import { LaterSkeleton } from './LaterSkeleton'
import { LinkCard } from './LinkCard'
import { ProposalReview } from './ProposalReview'
import type { Trip } from '../../../types'

export interface ChatSheetProps {
  isOpen: boolean
  onClose: () => void
  trip: Trip
  /** Tab the chat was opened from: picks the starter chips. */
  context?: string
  /** A link card was tapped: the shell closes the chat and opens `?open=<param>` (the same routing the emails use). */
  onOpenLink?: (openParam: string) => void
}

type ChatRow = ChatMessage & { thread_user_id?: string | null; turn_id?: string | null }

interface EchoMessage {
  id: string
  turnId: string
  content: string
}

const newId = (): string => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`)

const bubble = 'max-w-[85%] rounded-card px-4 py-2 text-body break-words whitespace-pre-wrap'
/** Mine: tinted, on the right. A reply is plain text, the full width. */
const mineBubble = `${bubble} ml-auto w-fit bg-[var(--action-soft)] text-[var(--text-primary)]`
const reply = 'min-w-0 break-words text-body text-[var(--text-primary)]'

/**
 * The chat is a full-height sheet (100dvh less 8px). `dvh` does not shrink for the phone's keyboard, so while one covers
 * the page the sheet takes the height that is left, and the box and Send stay above it.
 */
function useSheetAboveKeyboard(open: boolean, onResize: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const vv = window.visualViewport
    if (!open || !vv) return
    const update = () => {
      const panel = ref.current
      if (!panel) return
      const covered = window.innerHeight - vv.height - vv.offsetTop > 1
      for (const prop of ['height', 'max-height']) {
        if (covered) panel.style.setProperty(prop, `${Math.round(vv.height) - 8}px`, 'important')
        else panel.style.removeProperty(prop)
      }
      onResize()
    }
    update()
    vv.addEventListener('resize', update)
    return () => vv.removeEventListener('resize', update)
  }, [open, onResize])
  return ref
}

/**
 * Trip assistant. Private to the person (when the private-thread migration is live), streams its answer with a status line,
 * renders markdown safely, and shows suggested actions as cards built from structured data. Nothing is ever written
 * until the person taps Confirm; the write then goes through the same functions the screens use, under their own login.
 * Before the new tables / function exist it behaves as the old shared chat did (no cards arrive, no private header).
 */
export function ChatSheet({ isOpen, onClose, trip, context, onOpenLink }: ChatSheetProps) {
  const tripId = trip.id
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const { canManageTrip } = useTripPermissions(trip)
  const logActivity = useTripActivityLog(tripId)
  const { data: messages, isLoading } = useChatMessages(isOpen ? tripId : undefined)
  const { data: proposals } = useProposals(isOpen ? tripId : undefined)
  const { data: participants } = useParticipants(isOpen ? tripId : undefined)
  const { data: threadInfo } = useChatThreadInfo(isOpen ? tripId : undefined, user?.id)
  const { data: fetchedActions } = useChatActions(isOpen ? tripId : undefined)
  const { chatOn, availability } = useChatAvailability(tripId)
  const actionsOff = availability?.actions === false
  /** The server said no (403 chat_off) even though the page thought chat was on. */
  const [refusedOff, setRefusedOff] = useState<string | null>(null)
  const chatOff = !chatOn || refusedOff === tripId

  const [input, setInput] = useState('')
  const [echo, setEcho] = useState<EchoMessage[]>([])
  const [streamText, setStreamText] = useState<string | null>(null)
  const [statusLabel, setStatusLabel] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  /** The reply is still arriving (false from the moment the stream ends, while `sending` also covers the refetch after it). */
  const [streaming, setStreaming] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [retry, setRetry] = useState<{ text: string; turnId: string } | null>(null)
  const [currentTurn, setCurrentTurn] = useState<string | null>(null)
  const [known, setKnown] = useState<Record<string, ChatActionEnvelope>>({})
  const [showInfo, setShowInfo] = useState(false)
  const [actionsEnabled, setActionsEnabled] = useState<boolean | null>(null)
  const [clearedLocally, setClearedLocally] = useState<string | null>(null)
  const needsMoney = Object.values(known).some((a) => MONEY_KINDS.has(a.kind))
  const live = useChatLive(trip, user?.id, canManageTrip, isOpen, needsMoney)
  const scrollRef = useRef<HTMLDivElement>(null)
  /** Aborts the request in flight when the sheet closes; the server finishes and stores the reply, so asking again replays it. */
  const abortRef = useRef<AbortController | null>(null)
  useEffect(() => {
    if (!isOpen) abortRef.current?.abort()
  }, [isOpen])
  useEffect(() => () => abortRef.current?.abort(), [])

  // Everything below is per trip: opening the sheet for another trip must not show the last one's turn, cards or status.
  const shownTrip = useRef(tripId)
  useEffect(() => {
    if (shownTrip.current === tripId) return
    shownTrip.current = tripId
    setInput('')
    setEcho([])
    setStreamText(null)
    setStreaming(false)
    setStatusLabel(null)
    setNotice(null)
    setRetry(null)
    setCurrentTurn(null)
    setKnown({})
    setActionsEnabled(null)
    setClearedLocally(null)
    setShowLegacy(false)
  }, [tripId])

  const upsertAction = useCallback((a: ChatActionEnvelope) => setKnown((prev) => ({ ...prev, [a.id]: mergeAction(prev[a.id], a) })), [])

  // The server's rows are the truth whenever they arrive (a reload, another device, a refetch after a confirm).
  useEffect(() => {
    if (!fetchedActions?.length) return
    setKnown((prev) => {
      const next = { ...prev }
      // A late refetch never overwrites a card that has already finished (a stale snapshot lands after the tap's own result).
      for (const a of fetchedActions) next[a.id] = mergeAction(prev[a.id], a)
      return next
    })
  }, [fetchedActions])

  // "What changed since I last looked" reads the last-seen time, so it is stamped when the chat is closed, not opened.
  useEffect(() => {
    if (!isOpen) return
    return () => {
      void markChatSeen(tripId)
    }
  }, [isOpen, tripId])

  const revealed = useRevealedText(streamText ?? '', streamText !== null)

  const usersById = useMemo(() => {
    const map = new Map<string, { name: string; avatar_url: unknown; avatar_data: unknown }>()
    for (const p of participants ?? []) {
      map.set(p.user_id, {
        name: (p.user?.full_name || 'Someone').split(' ')[0],
        avatar_url: p.user?.avatar_url ?? null,
        avatar_data: p.user?.avatar_data ?? null,
      })
    }
    return map
  }, [participants])

  // ---- threads: legacy shared history is read-only and kept apart once private threads are live -------------------------
  const rows = useMemo(() => (messages ?? []) as ChatRow[], [messages])
  const threadsLive = !!threadInfo?.available || rows.some((m) => !!m.thread_user_id)
  const clearedAt = clearedLocally ?? threadInfo?.clearedAt ?? null
  const legacyRows = threadsLive ? rows.filter((m) => !m.thread_user_id) : []
  const myRows = threadsLive ? rows.filter((m) => m.thread_user_id === user?.id && (!clearedAt || (m.created_at ?? '') > clearedAt)) : rows
  const [showLegacy, setShowLegacy] = useState(false)

  // ---- legacy organizer proposals (ai_proposals): kept for organizers only; delete cards are never rendered (ProposalReview) -
  const pendingProposals = useMemo(() => {
    // My own staged proposals only: another organiser's pending proposal (and the wording they typed) belongs to their private chat.
    return ownPendingProposals(proposals, user?.id, canManageTrip, Date.now())
  }, [proposals, canManageTrip, user?.id])
  const proposalsById = useMemo(() => new Map(pendingProposals.map((p) => [p.id, p])), [pendingProposals])
  const inlineProposalIds = useMemo(() => {
    const ids = new Set<string>()
    for (const msg of rows) {
      const meta = msg.metadata as { proposal_id?: string } | null
      if (meta?.proposal_id) ids.add(meta.proposal_id)
    }
    return ids
  }, [rows])
  const orphanProposals = pendingProposals.filter((p) => !inlineProposalIds.has(p.id))

  // ---- actions grouped by the turn that proposed them -------------------------------------------------------------------
  const actionsByTurn = useMemo(() => {
    const map = new Map<string, ChatActionEnvelope[]>()
    const all = Object.values(known).sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? ''))
    for (const a of all) {
      const key = a.turn_id ?? 'none'
      map.set(key, [...(map.get(key) ?? []), a])
    }
    return map
  }, [known])
  const turnsWithMessage = new Set(myRows.filter((m) => m.role === 'assistant' && m.turn_id).map((m) => m.turn_id as string))
  // Once the stored reply for this turn is in the list, the streamed copy (and its echo / cards) must not also be drawn.
  const currentTurnStored = !!currentTurn && turnsWithMessage.has(currentTurn)
  const storedUserTurns = new Set(myRows.filter((m) => m.role === 'user' && m.turn_id).map((m) => m.turn_id as string))
  const detached = detachedActions(known, currentTurn, turnsWithMessage)

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight })
  }, [messages, echo, revealed, statusLabel, isOpen, orphanProposals.length, known])

  const toBottom = useCallback(() => scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight }), [])
  const panelRef = useSheetAboveKeyboard(isOpen && !chatOff, toBottom)

  // One filled button in the sheet: the newest suggestion still waiting for a tap. Older ones are outlined.
  const openCards = Object.values(known)
    .filter((a) => a.status === 'proposed' && a.kind !== 'open_screen' && a.requires !== 'link' && !(a.expires_at && Date.parse(a.expires_at) <= Date.now()))
    .sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? ''))
  const newestOpenId = openCards[openCards.length - 1]?.id

  // ---- confirming -----------------------------------------------------------------------------------------------------
  const runtime = useMemo<ActionRuntime | null>(() => {
    if (!user) return null
    const userId = user.id
    return {
      rpc: makeChatRpc(),
      onUpdate: upsertAction,
      actionsOff,
      refreshAvailability: () => void queryClient.invalidateQueries({ queryKey: queryKeys.chatAvailability(tripId) }),
      askAgain: (text) => setInput(`Please check this again and suggest it fresh: ${text}`.slice(0, 1000)),
      recheckServer: async () => {
        await queryClient.invalidateQueries({ queryKey: chatActionsKey(tripId) })
      },
      makeCtx: (): ExecCtx => ({
        tripId,
        userId,
        queryClient,
        live: () => readLive(queryClient, trip, userId, canManageTrip),
        refresh: () => refreshLive(queryClient, tripId),
        logActivity,
        deps: defaultDeps,
        now: () => new Date(),
      }),
    }
  }, [user, upsertAction, queryClient, tripId, trip, canManageTrip, logActivity, actionsOff])

  const renderActions = (list: ChatActionEnvelope[] | undefined) =>
    dedupeLinkCards(list ?? []).map((a) => {
      if (a.kind === 'open_screen') {
        const link = resolveLink(a.params)
        return link && onOpenLink ? (
          <LinkCard
            key={a.id}
            link={link}
            onOpen={(p) => {
              onClose()
              onOpenLink(p)
            }}
          />
        ) : null
      }
      return runtime ? <ActionCard key={a.id} action={a} live={live} runtime={runtime} primary={a.id === newestOpenId} /> : null
    })

  // ---- sending ------------------------------------------------------------------------------------------------------
  const send = async (text: string, reuseTurnId?: string) => {
    const trimmed = text.trim()
    if (!trimmed || sending) return
    const turnId = reuseTurnId ?? newId()
    setInput('')
    setNotice(null)
    setRetry(null)
    setSending(true)
    setStreaming(true)
    setCurrentTurn(turnId)
    if (!reuseTurnId) setEcho((prev) => [...prev, { id: `echo-${turnId}`, turnId, content: trimmed }])
    setStreamText('')
    setStatusLabel(null)

    let failed = false
    const controller = new AbortController()
    abortRef.current = controller
    try {
      await streamChatMessage(
        tripId,
        trimmed,
        {
          onText: (delta) => {
            if (shownTrip.current !== tripId) return
            setStatusLabel(null)
            setStreamText((prev) => (prev ?? '') + delta)
          },
          onStatus: (label) => {
            if (shownTrip.current === tripId) setStatusLabel(label)
          },
          onAction: (a) => shownTrip.current === tripId && upsertAction({ ...a, turn_id: a.turn_id ?? turnId }),
          onProposal: () => queryClient.invalidateQueries({ queryKey: queryKeys.proposals(tripId) }),
          onDone: (_full, info) => {
            setStreaming(false)
            setStatusLabel(null)
            if (info?.actionsEnabled != null) setActionsEnabled(info.actionsEnabled)
          },
          onError: (error) => {
            failed = true
            setStreaming(false)
            setStatusLabel(null)
            setNotice(error)
          },
        },
        { turnId, page: spaceFor(context), signal: controller.signal }
      )
    } catch (err) {
      failed = true
      if (isAbortError(err)) {
        // The sheet was closed mid-answer: no error to show. The turn id is kept, so "Try again" (or the stored reply arriving) picks it up.
        setNotice('Your answer is still being written. Open this again in a moment to see it.')
      } else if (err instanceof ChatOffError) {
        failed = false // retrying cannot help
        setRefusedOff(tripId)
        void queryClient.invalidateQueries({ queryKey: queryKeys.chatAvailability(tripId) })
      } else if (err instanceof ChatQuotaError) {
        setNotice(err.message) // raw-error-ok: ChatQuotaError carries the limit's sentence
        if (err.code === 'spend_limit') failed = false // retrying cannot help until usage ages out
      } else setNotice(friendlyMessage(err))
    } finally {
      if (failed) setRetry({ text: trimmed, turnId })
      // The turn is over however it ended: the status line goes now, not after the refetch below.
      setStreaming(false)
      setStatusLabel(null)
      await Promise.all([queryClient.invalidateQueries({ queryKey: queryKeys.chatMessages(tripId) }), queryClient.invalidateQueries({ queryKey: chatActionsKey(tripId) })])
      setStreamText(null)
      setStatusLabel(null)
      if (!failed) setEcho([])
      setSending(false)
    }
  }

  const onChip = (chip: ChatChip) => (chip.insert ? setInput(chip.insert) : void send(chip.label))

  const onNewChat = async () => {
    try {
      const at = await startNewChat(tripId)
      if (at) {
        setClearedLocally(at)
        setEcho([])
        setNotice(null)
        setRetry(null)
        setCurrentTurn(null)
        setStreamText(null)
        setStreaming(false)
        setStatusLabel(null)
        // Link cards are not stored anywhere else: they belong to the chat that was just closed.
        setKnown(withoutLinkCards)
        void queryClient.invalidateQueries({ queryKey: chatThreadKey(tripId, user?.id ?? '') })
      }
    } catch (err) {
      setNotice(friendlyMessage(err))
    }
  }

  // When the server says actions are off for this trip, only the question chips are offered.
  const chips = chipsFor(spaceFor(context), canManageTrip).filter((c) => actionsEnabled !== false || !c.insert)
  const hasThread = myRows.length > 0 || echo.length > 0 || legacyRows.length > 0

  const renderMessage = (msg: ChatRow, readOnly = false) => {
    const isUser = msg.role === 'user'
    const sender = msg.user_id ? usersById.get(msg.user_id) : undefined
    const mine = msg.user_id === user?.id
    const meta = msg.metadata as { proposal_id?: string } | null
    const inlineProposal = meta?.proposal_id ? proposalsById.get(meta.proposal_id) : undefined
    // Buttons come back from the stored reply; while this device still holds the live ones for the turn, those are drawn instead (never both).
    const liveHasLinks = !!msg.turn_id && (actionsByTurn.get(msg.turn_id) ?? []).some((a) => a.kind === 'open_screen')
    const keptLinks = msg.role === 'assistant' && !liveHasLinks ? storedLinks(msg.metadata) : []
    return (
      <div key={msg.id}>
        {isUser && mine ? (
          <div className={mineBubble}>{msg.content}</div>
        ) : isUser ? (
          <div className="flex items-end gap-2">
            <UserAvatar avatarData={sender ?? null} size="xs" alt={sender ? '' : undefined} />
            <div className={`${bubble} bg-[var(--surface-sunken)] text-[var(--text-primary)]`}>
              {sender && <span className="block text-meta font-semibold text-[var(--text-muted)]">{sender.name}</span>}
              {msg.content}
            </div>
          </div>
        ) : (
          <div className={reply}>
            <ChatMarkdown>{msg.content}</ChatMarkdown>
          </div>
        )}
        {!readOnly && inlineProposal && (
          <div className="mt-2">
            <ProposalReview proposal={inlineProposal} trip={trip} />
          </div>
        )}
        {!readOnly && msg.role === 'assistant' && msg.turn_id && actionsByTurn.get(msg.turn_id) && <div className="mt-2 space-y-2">{renderActions(actionsByTurn.get(msg.turn_id))}</div>}
        {!readOnly && msg.role === 'assistant' && keptLinks.length > 0 && onOpenLink && (
          <div className="mt-2 space-y-2">
            {keptLinks.map((link) => (
              <LinkCard
                key={link.openParam}
                link={link}
                onOpen={(p) => {
                  onClose()
                  onOpenLink(p)
                }}
              />
            ))}
          </div>
        )}
      </div>
    )
  }

  if (chatOff) {
    return (
      <Modal isOpen={isOpen} onClose={onClose} size="lg" title="Assistant">
        <p className="py-6 text-center text-body text-[var(--text-secondary)]" role="status">
          {CHAT_OFF_MESSAGE}
        </p>
      </Modal>
    )
  }

  const thinking = statusLine({ streaming, hasText: !!revealed, label: statusLabel })

  return (
    <Modal
      ref={panelRef}
      isOpen={isOpen}
      onClose={onClose}
      size="lg"
      title="Assistant"
      className="h-[calc(100dvh-8px)] !max-h-[calc(100dvh-8px)] md:h-[80dvh] md:!max-h-[90dvh]"
      footer={
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void send(input)
          }}
        >
          <div className="min-w-0 flex-1">
            <TextArea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              rows={1}
              className="min-h-12 resize-none"
              aria-label="Ask the assistant"
              placeholder="Ask about the trip…"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  void send(input)
                }
              }}
            />
          </div>
          <Button type="submit" variant="secondary" isLoading={sending} disabled={!input.trim()}>
            Send
          </Button>
        </form>
      }
    >
      <div className="flex h-full flex-col">
        {/* At large text the buttons go under the line rather than off the sheet. */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
          <p className="min-w-[min(100%,8em)] flex-1 break-words text-meta text-[var(--text-muted)]">{threadsLive ? 'Only you see this chat' : 'Ask about plans, money and who is coming'}</p>
          <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-2">
            <IconButton icon="info" label="What can the assistant do?" aria-expanded={showInfo} onClick={() => setShowInfo((v) => !v)} />
            {threadsLive && (
              <Button size="sm" variant="quiet" onClick={() => void onNewChat()} disabled={sending}>
                New chat
              </Button>
            )}
          </div>
        </div>
        {showInfo && <p className="mb-2 rounded-control bg-[var(--surface-sunken)] px-3 py-2 text-body text-[var(--text-secondary)]">It can look things up and suggest changes. Nothing changes until you approve a suggestion.</p>}

        <div ref={scrollRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto">
          {legacyRows.length > 0 && (
            <div>
              <Button size="sm" variant="quiet" aria-expanded={showLegacy} onClick={() => setShowLegacy((v) => !v)}>
                {showLegacy ? 'Hide earlier group chat' : `Earlier group chat (${legacyRows.length})`}
              </Button>
              {showLegacy && <p className="mt-1 text-meta text-[var(--text-muted)]">Earlier group chat, visible to everyone on the trip.</p>}
              {showLegacy && <div className="mt-2 space-y-4">{legacyRows.map((m) => renderMessage(m, true))}</div>}
            </div>
          )}

          {isLoading ? (
            <LaterSkeleton />
          ) : !hasThread ? (
            <div className="space-y-1 py-4">
              <p className="break-words text-body font-semibold text-[var(--text-primary)]">Ask anything about {trip.name}</p>
              <p className="text-body text-[var(--text-secondary)]">Or ask me to do things: add a to-do, record your answer, log an expense. You confirm before anything changes.</p>
            </div>
          ) : (
            <>
              {myRows.map((m) => renderMessage(m))}

              {echo.filter((msg) => !storedUserTurns.has(msg.turnId)).map((msg) => (
                <div key={msg.id} className={mineBubble}>
                  {msg.content}
                </div>
              ))}
            </>
          )}

          {streamText !== null && !currentTurnStored && (
            <div className={reply} aria-live="polite">
              {revealed ? <ChatMarkdown>{revealed}</ChatMarkdown> : <span className="text-[var(--text-muted)]">{thinking ?? ''}</span>}
              {revealed && thinking && <span className="mt-1 block text-meta text-[var(--text-muted)]">{thinking}</span>}
            </div>
          )}

          {currentTurn && actionsByTurn.get(currentTurn) && !currentTurnStored && <div className="space-y-2">{renderActions(actionsByTurn.get(currentTurn))}</div>}
          {detached.length > 0 && <div className="space-y-2">{renderActions(detached)}</div>}

          {orphanProposals.map((proposal) => (
            <ProposalReview key={proposal.id} proposal={proposal} trip={trip} />
          ))}

          {notice && !(retry && turnsWithMessage.has(retry.turnId)) && (
            <Banner
              tone={retry ? 'danger' : 'warn'}
              role="alert"
              action={
                retry && !sending && !turnsWithMessage.has(retry.turnId) ? (
                  <Button size="md" variant="secondary" onClick={() => void send(retry.text, retry.turnId)}>
                    Try again
                  </Button>
                ) : undefined
              }
            >
              {notice}
            </Banner>
          )}

          {!sending && (
            <div className="flex flex-wrap gap-2">
              {chips.map((chip) => (
                <Chip key={chip.label} className="!h-auto min-h-11 max-w-full py-2 text-left" onClick={() => onChip(chip)}>
                  {chip.label}
                </Chip>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}
