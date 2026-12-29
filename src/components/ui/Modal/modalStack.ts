/**
 * The one registry of open sheets and dialogs.
 *
 * Every open `Modal` registers here. That gives the app, in one place:
 *  - which sheet is on top (only the top one answers Escape and Tab);
 *  - one scroll lock that holds until the LAST sheet closes (a counter, so closing an inner sheet never frees the page
 *    while the outer one is still open);
 *  - `inert` on everything behind the top sheet (the page, and any sheet underneath), so focus and taps cannot reach it;
 *  - one browser-history entry per open sheet, so the phone's Back gesture (or the browser Back button) closes the top
 *    sheet and does NOT leave the trip. A sheet given a `historyKey` also writes `?sheet=<key>` into the address, so the
 *    link can be shared and reopened after a refresh.
 *
 * It talks to `window.history` directly and never to the router, so it works under any router and in tests. It only
 * ever adds `state.__sheet` to the current entry's state and `sheet` to the query string, so the router's own `idx` and
 * `key` survive and the existing `?open=` links are untouched.
 */

export interface SheetRegistration {
  /** Unique per open sheet. */
  id: string
  /** Optional name written to the address as `?sheet=<key>`. */
  historyKey?: string
  /** Close the sheet (the Back button reached it). Must lead to the sheet's `isOpen` going false. */
  requestClose: () => void
  /** The sheet's outermost element, used to make everything else inert. */
  getRoot: () => HTMLElement | null
}

interface Entry extends SheetRegistration {
  /** Set once the sheet has been released or closed by Back, so nothing touches the history twice. */
  done: boolean
  /** True while this sheet has a history entry that is still waiting to be pushed. */
  pushed: boolean
}

const stack: Entry[] = []
let lockCount = 0
let savedOverflow = ''
let savedPaddingRight = ''

/** History work that has to wait until an earlier `history.back()` has finished (its popstate has not arrived yet). */
let pendingBacks = 0
const queue: Array<() => void> = []
let backTimer: ReturnType<typeof setTimeout> | null = null
let listening = false

const SHEET_STATE_KEY = '__sheet'

/**
 * Entries left in the history by sheets that closed while something else was newer (two sheets closing at once, or a
 * navigation made while closing). Nothing is open for them, so Back steps straight over them.
 */
const deadEntries = new Set<string>()

function currentSheetId(): string | undefined {
  return window.history.state?.[SHEET_STATE_KEY]
}

// ---------------------------------------------------------------------------
// Stack queries
// ---------------------------------------------------------------------------

export function isTopModal(id: string): boolean {
  return stack.length > 0 && stack[stack.length - 1].id === id
}

export function openModalCount(): number {
  return stack.length
}

/** Number of history entries our open sheets currently own (used to work out how far "back to the dashboard" is). */
export function sheetHistoryDepth(): number {
  return stack.filter((e) => e.pushed).length
}

// ---------------------------------------------------------------------------
// Scroll lock and inert
// ---------------------------------------------------------------------------

function lockScroll() {
  if (typeof document === 'undefined') return
  if (lockCount === 0) {
    savedOverflow = document.body.style.overflow
    savedPaddingRight = document.body.style.paddingRight
    document.body.style.overflow = 'hidden'
  }
  lockCount++
}

function unlockScroll() {
  if (typeof document === 'undefined') return
  lockCount = Math.max(0, lockCount - 1)
  if (lockCount === 0) {
    document.body.style.overflow = savedOverflow
    document.body.style.paddingRight = savedPaddingRight
  }
}

function setInert(el: Element | null, on: boolean) {
  if (!el) return
  if (on) el.setAttribute('inert', '')
  else el.removeAttribute('inert')
}

function applyInert() {
  if (typeof document === 'undefined') return
  const top = stack[stack.length - 1]
  setInert(document.getElementById('root'), stack.length > 0)
  for (const e of stack) setInert(e.getRoot(), e !== top)
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

function urlWithSheet(key: string | undefined): string {
  const url = new URL(window.location.href)
  if (key) url.searchParams.set('sheet', key)
  else url.searchParams.delete('sheet')
  return url.pathname + url.search + url.hash
}

function pushSheetEntry(entry: Entry, how: 'pushState' | 'replaceState' = 'pushState') {
  const base = window.history.state && typeof window.history.state === 'object' ? window.history.state : {}
  window.history[how]({ ...base, [SHEET_STATE_KEY]: entry.id }, '', urlWithSheet(entry.historyKey))
  entry.pushed = true
}

/** Give a sheet that stayed open its entry back, underneath a sheet it has just opened (the "discard changes?" question). */
function restoreSheetEntry(entry: Entry) {
  const above = stack.slice(stack.indexOf(entry) + 1).filter((e) => e.pushed)
  if (above.length === 1 && currentSheetId() === above[0].id) {
    pushSheetEntry(entry, 'replaceState')
    pushSheetEntry(above[0])
  } else pushSheetEntry(entry)
}

function runQueue() {
  while (pendingBacks === 0 && queue.length > 0) {
    const job = queue.shift()
    job?.()
  }
}

/** Do `job` now, or as soon as the history is idle (no `history.back()` still in flight). */
function whenHistoryIdle(job: () => void) {
  if (pendingBacks === 0 && queue.length === 0) job()
  else queue.push(job)
}

function startBack() {
  pendingBacks++
  if (backTimer) clearTimeout(backTimer)
  // If the browser never reports the pop (a test environment, or a blocked back), do not stay blocked for ever.
  backTimer = setTimeout(() => {
    pendingBacks = 0
    backTimer = null
    runQueue()
  }, 400)
  window.history.back()
}

/**
 * Remove the entry of a sheet that was closed from the screen. It waits until the rest of the current update has run: a
 * link that closes the sheet and navigates in the same commit must not have its navigation undone by our `back()`.
 */
function removeEntry(id: string) {
  pendingBacks++
  queueMicrotask(() => {
    if (pendingBacks === 0) return // reset in the meantime
    pendingBacks--
    if (currentSheetId() === id) startBack()
    else {
      deadEntries.add(id)
      runQueue()
    }
  })
}

/** If Back has landed on a dead entry, keep going. */
function skipDeadEntry(): boolean {
  const id = currentSheetId()
  if (!id || !deadEntries.delete(id)) return false
  startBack()
  return true
}

function onPopState() {
  if (pendingBacks > 0) {
    pendingBacks--
    if (pendingBacks === 0 && backTimer) {
      clearTimeout(backTimer)
      backTimer = null
    }
    if (pendingBacks === 0 && skipDeadEntry()) return
    runQueue()
    return
  }
  // A real Back: close the top sheet that owns a history entry.
  for (let i = stack.length - 1; i >= 0; i--) {
    const entry = stack[i]
    if (!entry.pushed) continue
    entry.pushed = false
    entry.requestClose()
    // If the sheet decided to stay open (for example "discard your changes?"), give it its entry back, so the next
    // Back still has a sheet to close instead of leaving the page.
    setTimeout(() => {
      if (!entry.done && stack.includes(entry) && !entry.pushed) whenHistoryIdle(() => restoreSheetEntry(entry))
    }, 60)
    break
  }
  skipDeadEntry()
}

function ensureListening() {
  if (listening || typeof window === 'undefined') return
  window.addEventListener('popstate', onPopState)
  listening = true
}

// ---------------------------------------------------------------------------
// Register / release
// ---------------------------------------------------------------------------

/**
 * Registers an open sheet. Returns the function that releases it (call it when the sheet closes or unmounts).
 * Releasing from the UI (X, backdrop, Escape, a Save that closes) removes its history entry with `history.back()` when
 * it is still the newest one; a sheet that is not the newest leaves its entry behind, and Back steps over it.
 */
export function registerModal(reg: SheetRegistration): () => void {
  const entry: Entry = { ...reg, done: false, pushed: false }
  stack.push(entry)
  lockScroll()
  applyInert()
  if (typeof window !== 'undefined') {
    ensureListening()
    whenHistoryIdle(() => {
      if (!entry.done) pushSheetEntry(entry)
    })
  }

  return () => {
    if (entry.done) return
    entry.done = true
    const index = stack.indexOf(entry)
    if (index >= 0) stack.splice(index, 1)
    unlockScroll()
    applyInert()
    if (typeof window === 'undefined') return
    if (entry.pushed) {
      entry.pushed = false
      if (currentSheetId() === entry.id) whenHistoryIdle(() => removeEntry(entry.id))
      else deadEntries.add(entry.id)
    }
  }
}

/** For tests: forget everything (a test that fails half way must not leak a scroll lock into the next one). */
export function resetModalStackForTests() {
  stack.length = 0
  lockCount = 0
  pendingBacks = 0
  queue.length = 0
  deadEntries.clear()
  if (backTimer) clearTimeout(backTimer)
  backTimer = null
  if (typeof document !== 'undefined') {
    document.body.style.overflow = ''
    setInert(document.getElementById('root'), false)
  }
}
