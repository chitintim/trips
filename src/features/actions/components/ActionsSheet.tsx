import { useEffect, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Banner, Button, Card, Disclosure, EmptyState, Icon, Modal, Row, Section, Skeleton, useToast } from '../../../components/ui'
import { scrollBehaviour } from '../../../components/ui/scrollBehaviour'
import { useAuth } from '../../../hooks/useAuth'
import { useParticipants } from '../../../lib/queries/useTrip'
import { useActions, useClaimAction, useDeleteAction, useTodoWhoSupport, useToggleActionDone } from '../../../lib/queries/useActions'
import { shouldLogChecklistCompletion, useChecklists, useClaimChecklistItem, useDeleteChecklistItem, useToggleChecklistItem } from '../../../lib/queries/useChecklists'
import { DEEP_LINKS } from '../../../lib/todos/copy'
import { HELD_HEADING } from '../../../lib/todos/heldTodos'
import { useTripActivityLog } from '../../organizer/lib/activity'
import { ARCHIVED_BANNER } from '../../trip-lifecycle/lib/tripWritable'
import { useTodoGroups } from '../lib/useTodoGroups'
import { useTodos } from '../../../lib/queries/useTodos'
import type { Todo } from '../../../lib/todos/types'
import { TODO_ICON, todoTitle } from '../../today/lib/todoRows'
import type { SavedTodo } from '../lib/useTodoForm'
import { keepFocusWhenItLeaves } from '../lib/keepFocus'
import { TodoRow } from './TodoRow'
import { TodoDetailSheet } from './TodoDetailSheet'
import { TodoFormModal } from './TodoFormModal'
import {
  AFTER_REPLY_HINT,
  GRABS_HINT,
  NEW_TODO_LABEL,
  SECTION_AFTER_REPLY,
  SECTION_DONE,
  SECTION_EVERYONE,
  SECTION_GRABS,
  SECTION_LEFT_OPEN,
  SECTION_OTHERS,
  SECTION_YOURS,
  TODO_ADDED,
  TODOS_EMPTY_BODY,
  TODOS_EMPTY_TITLE,
  TODOS_FINISHED_EMPTY_BODY,
  TODOS_FINISHED_EMPTY_TITLE,
  TODOS_FINISHED_NOTE,
  TODOS_TITLE,
  YOURS_EMPTY,
} from '../lib/todoLabels'
import { canCreate, rowDomId, BRING_ROW_ID_PREFIX, ROW_ID_PREFIX } from '../lib/todoModel'
import type { TodoView, Viewer } from '../lib/todoModel'
import { friendlyMessage } from '../../../lib/errors/friendlyError'

export interface ActionsSheetProps {
  isOpen: boolean
  onClose: () => void
  tripId: string
  isOrganizer: boolean
  /**
   * Legacy hint from the two-segment sheet. 'bring' now scrolls to "Up for grabs"
   * (where unclaimed bring items live) when there is no `highlightId`.
   */
  initialSegment?: 'actions' | 'bring'
  /** To-do (`trip_actions.id`) or bring item (`trip_checklists.id`) to scroll to and briefly highlight on open. */
  highlightId?: string
}

const HIGHLIGHT_CLASSES = ['bg-[var(--action-soft)]']
const HIGHLIGHT_MS = 2200
const GRABS_SECTION_ID = 'todo-section-grabs'
/** Cards in a sheet reach out to its edges, so the rows line up with the headings. */
const LIST = '-mx-[16px]'

/**
 * "After you reply": everything that waits for the reply, the same number Today says is waiting. The shared to-dos are drawn as usual
 * (`children`); the questions that wait with them have no to-do of their own, so each is a row that opens it. (Travel details are only
 * asked of somebody who is coming, so they never wait.)
 */
function AfterReplySection({ id = 'todo-section-yours', title = SECTION_AFTER_REPLY, questions, shared, onOpen, children }: { id?: string; title?: string; questions: Todo[]; shared: number; onOpen: (todo: Todo) => void; children: ReactNode }) {
  if (shared + questions.length === 0) return null
  return (
    <Section id={id} level={3} title={title} count={shared + questions.length}>
      <p className="mb-2 text-meta text-[var(--text-muted)]">{AFTER_REPLY_HINT}</p>
      <Card noPadding className={LIST}>
        {questions.map((t) => (
          <Row key={t.id} leading={<Icon name={TODO_ICON[t.kind]} />} title={todoTitle(t)} meta={t.subtitle ?? undefined} onClick={() => onOpen(t)} />
        ))}
        {children}
      </Card>
    </Section>
  )
}

/**
 * The To-dos sheet (UX redesign 2.3): trip actions and the bring list as ONE
 * list, grouped by whose job it is.
 *
 *   Yours       assigned or claimed by you, or Everyone and you haven't ticked yours
 *               ("After you reply" while you have not answered "Are you coming?")
 *   Everyone    group to-dos you've done (or aren't part of): "x of y done"
 *   With others named or claimed by someone else
 *   Up for grabs  "Anyone" to-dos nobody has claimed yet (incl. bring items)
 *   Done        folded away
 *
 * Finished and archived trips show the same items read-only as history.
 */
export function ActionsSheet({ isOpen, onClose, tripId, isOrganizer, initialSegment, highlightId }: ActionsSheetProps) {
  const { user } = useAuth()
  const { showToast } = useToast()
  const navigate = useNavigate()
  const { data: participants } = useParticipants(tripId)
  const actionsQuery = useActions(tripId)
  const checklistsQuery = useChecklists(tripId)
  const whoSupported = useTodoWhoSupport()
  const logActivity = useTripActivityLog(tripId)

  const deleteAction = useDeleteAction(tripId)
  const toggleAction = useToggleActionDone(tripId)
  const claimAction = useClaimAction(tripId)
  const deleteItem = useDeleteChecklistItem(tripId)
  const toggleItem = useToggleChecklistItem(tripId)
  const claimItem = useClaimChecklistItem(tripId)

  const { views, groups, finished, archived, holding, waitingFor, isParticipant, today, isLoading, failed } = useTodoGroups(tripId)
  const todos = useTodos(tripId)
  const heldQuestions = holding ? todos.held.filter((t) => t.kind === 'answer') : []

  // On the waitlist or not sure: the to-dos for everyone wait in their own group; their own stay under "Yours".
  const waitingViews = waitingFor ? groups.yours.filter((v) => v.mode === 'everyone') : []
  const yours = waitingFor ? groups.yours.filter((v) => v.mode !== 'everyone') : groups.yours

  // One sheet at a time: this one closes (taking `?sheet=todos` with it) before the question opens, and Back from the question is the trip.
  const openQuestion = (todo: Todo) => {
    onClose()
    navigate(`/${tripId}${todo.link}`)
  }

  // The sheet is conditionally mounted by its caller, so these initialisers run fresh on every open.
  const [form, setForm] = useState<{ editing: TodoView | null } | null>(null)
  const [openKey, setOpenKey] = useState<string | null>(null)
  const [showDone, setShowDone] = useState(false)
  const [busyKeys, setBusyKeys] = useState<ReadonlySet<string>>(new Set())

  // An archived trip shows its to-dos exactly as history, like a finished one: nothing can be ticked, claimed, edited or added.
  const viewer: Viewer = { userId: user?.id, isOrganizer, isParticipant, finished: finished || archived, today, whoSupported }
  const opened = openKey ? views.find((v) => v.key === openKey) : undefined

  // `?open=todo:<id>` / `bring:<id>`: expand "Done" if the target is there, then scroll to the row and tint it for a moment.
  const highlightedIsDone = !!highlightId && groups.done.some((v) => v.id === highlightId)
  useEffect(() => {
    if (highlightedIsDone) setShowDone(true)
  }, [highlightedIsDone])
  const dataReady = !isLoading && !failed
  useEffect(() => {
    if (!dataReady) return
    let off: ReturnType<typeof setTimeout> | undefined
    let el: HTMLElement | null = null
    const on = setTimeout(() => {
      if (highlightId) {
        el = document.getElementById(`${ROW_ID_PREFIX}${highlightId}`) ?? document.getElementById(`${BRING_ROW_ID_PREFIX}${highlightId}`)
        if (!el) return
        el.scrollIntoView({ block: 'center', behavior: scrollBehaviour() })
        el.classList.add(...HIGHLIGHT_CLASSES)
        off = setTimeout(() => el?.classList.remove(...HIGHLIGHT_CLASSES), HIGHLIGHT_MS)
      } else if (initialSegment === 'bring') {
        document.getElementById(GRABS_SECTION_ID)?.scrollIntoView({ block: 'start', behavior: scrollBehaviour() })
      }
    }, 150)
    return () => {
      clearTimeout(on)
      clearTimeout(off)
      el?.classList.remove(...HIGHLIGHT_CLASSES)
    }
    // Re-run only when the target or data readiness changes (and when a done target is revealed).
  }, [highlightId, initialSegment, dataReady, showDone])

  const withBusy = async (key: string, fn: () => Promise<unknown>, errorMessage: string) => {
    setBusyKeys((prev) => new Set(prev).add(key))
    try {
      await fn()
    } catch (err) {
      showToast({ type: 'error', message: errorMessage, description: friendlyMessage(err) })
    } finally {
      setBusyKeys((prev) => {
        const next = new Set(prev)
        next.delete(key)
        return next
      })
    }
  }

  const handleDelete = (view: TodoView) => {
    void withBusy(
      view.key,
      async () => {
        await (view.source === 'action' ? deleteAction.mutateAsync(view.id) : deleteItem.mutateAsync(view.id))
        setOpenKey(null)
      },
      "Couldn't delete this to-do"
    )
  }

  const handleTick = (view: TodoView, done: boolean) => {
    if (!user) return
    keepFocusWhenItLeaves()
    const onError = (err: unknown) => showToast({ type: 'error', message: "Couldn't update this to-do", description: friendlyMessage(err) })
    if (view.source === 'action') {
      toggleAction.mutate(
        { actionId: view.id, isGroupAction: view.mode === 'everyone', userId: user.id, done, anyone: view.mode === 'anyone' },
        { onError, onSuccess: () => done && showToast({ type: 'success', message: 'To-do done' }) }
      )
      return
    }
    toggleItem.mutate(
      { id: view.id, done, doneBy: user.id },
      {
        onError,
        onSuccess: () => {
          if (!done) return
          showToast({ type: 'success', message: 'To-do done' })
          if (shouldLogChecklistCompletion(tripId, view.id, Date.now())) {
            logActivity({ verb: 'checklist_completed', entity: { type: 'checklist_item', id: view.id, label: view.title } })
          }
        },
      }
    )
  }

  const handleClaim = (view: TodoView, claim: boolean) => {
    if (!user) return
    void withBusy(
      view.key,
      () =>
        view.source === 'action'
          ? claimAction.mutateAsync({ id: view.id, userId: user.id, claim })
          : claimItem.mutateAsync({ id: view.id, userId: user.id, claim }),
      claim ? "Couldn't take this one" : "Couldn't give this one back"
    )
  }

  const handleSaved = ({ id, source, created }: SavedTodo) => {
    if (!created) return
    const view = () => {
      if (!id) return
      const row = document.getElementById(rowDomId({ source, id }))
      if (!row) {
        navigate(`/${tripId}${source === 'checklist' ? DEEP_LINKS.bring(id) : DEEP_LINKS.todo(id)}`)
        return
      }
      row.scrollIntoView({ block: 'center', behavior: scrollBehaviour() })
      row.classList.add(...HIGHLIGHT_CLASSES)
      setTimeout(() => row.classList.remove(...HIGHLIGHT_CLASSES), HIGHLIGHT_MS)
    }
    showToast({ type: 'success', message: TODO_ADDED, action: id ? { label: 'View', onClick: view } : undefined })
  }

  const rows = (list: TodoView[]) =>
    list.map((view) => (
      <TodoRow
        key={view.key}
        view={view}
        participants={participants ?? []}
        viewer={viewer}
        holding={holding || (waitingFor ? 'everyone' : false)}
        busy={busyKeys.has(view.key)}
        onTick={(done) => handleTick(view, done)}
        onClaim={() => handleClaim(view, true)}
        onOpen={() => setOpenKey(view.key)}
      />
    ))

  const section = (id: string, title: string, list: TodoView[], hint?: string) =>
    list.length === 0 ? null : (
      <Section id={id} level={3} title={title} count={list.length}>
        {hint && <p className="mb-2 text-meta text-[var(--text-muted)]">{hint}</p>}
        <Card noPadding className={LIST}>
          {rows(list)}
        </Card>
      </Section>
    )

  const mayCreate = canCreate(viewer)
  // Questions that wait for the reply count as something to show: Today says they are waiting here.
  const isEmpty = views.length === 0 && heldQuestions.length === 0
  const newButton = (
    <Button write fullWidth leftIcon={<Icon name="add" size={20} />} onClick={() => setForm({ editing: null })}>
      {NEW_TODO_LABEL}
    </Button>
  )

  return (
    <Modal isOpen={isOpen} onClose={onClose} size="lg" title={TODOS_TITLE}>
      <div className="space-y-6">
        {archived && <Banner>{ARCHIVED_BANNER}</Banner>}
        {finished && !archived && <Banner>{TODOS_FINISHED_NOTE}</Banner>}

        {isLoading || (holding && views.length === 0 && todos.isLoading) ? (
          <Skeleton variant="list" lines={4} />
        ) : failed ? (
          <EmptyState
            title="Couldn't load the to-dos"
            description="Check your connection and try again."
            action={
              <Button
                variant="secondary"
                onClick={() => {
                  void actionsQuery.refetch()
                  void checklistsQuery.refetch()
                }}
              >
                Try again
              </Button>
            }
          />
        ) : isEmpty ? (
          <div>
            <EmptyState title={finished ? TODOS_FINISHED_EMPTY_TITLE : TODOS_EMPTY_TITLE} description={finished ? TODOS_FINISHED_EMPTY_BODY : TODOS_EMPTY_BODY} />
            {mayCreate && newButton}
          </div>
        ) : (
          <>
            {mayCreate && newButton}
            {!finished && !holding && yours.length === 0 && waitingViews.length === 0 && (
              <Section level={3} title={SECTION_YOURS}>
                <p className="text-meta text-[var(--text-muted)]">{YOURS_EMPTY}</p>
              </Section>
            )}
            {holding ? (
              <AfterReplySection questions={heldQuestions} shared={groups.yours.length} onOpen={openQuestion}>
                {rows(groups.yours)}
              </AfterReplySection>
            ) : (
              section('todo-section-yours', SECTION_YOURS, yours)
            )}
            {waitingFor && (
              <AfterReplySection id="todo-section-waiting" title={HELD_HEADING[waitingFor]} questions={[]} shared={waitingViews.length} onOpen={openQuestion}>
                {rows(waitingViews)}
              </AfterReplySection>
            )}
            {section('todo-section-everyone', SECTION_EVERYONE, groups.everyone)}
            {section('todo-section-others', SECTION_OTHERS, groups.others)}
            {section(GRABS_SECTION_ID, SECTION_GRABS, groups.upForGrabs, GRABS_HINT)}
            {section('todo-section-left-open', SECTION_LEFT_OPEN, groups.leftOpen)}

            {groups.done.length > 0 && (
              <Card noPadding className={LIST}>
                <Disclosure title={`${SECTION_DONE} ${groups.done.length}`} open={showDone} onOpenChange={setShowDone}>
                  <div className="inset-line">{rows(groups.done)}</div>
                </Disclosure>
              </Card>
            )}
          </>
        )}
      </div>

      {opened && (
        <TodoDetailSheet
          key={opened.key}
          view={opened}
          participants={participants ?? []}
          viewer={viewer}
          holding={holding || (waitingFor ? 'everyone' : false)}
          busy={busyKeys.has(opened.key)}
          onClose={() => setOpenKey(null)}
          onUnclaim={() => {
            handleClaim(opened, false)
            setOpenKey(null)
          }}
          onEdit={() => {
            setOpenKey(null)
            setForm({ editing: opened })
          }}
          onDelete={() => handleDelete(opened)}
        />
      )}

      {form && <TodoFormModal tripId={tripId} editing={form.editing} onClose={() => setForm(null)} onSaved={handleSaved} />}
    </Modal>
  )
}
