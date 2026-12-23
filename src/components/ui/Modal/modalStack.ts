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
  /** Stands in while a sheet's code is fetched: the sheet that replaces it takes over its history entry, so the history does not move. */
  placeholder?: boolean
  /** The sheet's outermost element, used to make everything else inert. */
  getRoot: () => HTMLElement | null
}

interface Entry extends SheetRegistration {
  /** Set once the sheet has been released or closed by Back, so nothing touches the history twice. */
  done: boolean
  /** True while this sheet has a history entry that is still waiting to be pushed. */
  pushed: boolean
  /** The router's index of that entry (a navigation from inside the sheet leaves the index behind it). */
  idx: number
}

const stack: Entry[] = []
const openListeners = new Set<() => void>()

/** Told whenever a sheet opens or closes. */
export function subscribeModals(listener: () => void): () => void {
  openListeners.add(listener)
  return () => openListeners.delete(listener)
}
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

/** Every history token this page load writes starts with this, so a token left by an earlier load (before a refresh) can be told apart. */
const PAGE_TOKEN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}:`

/** Dead entries that a navigation buried under a newer page: token -> the router's index of the entry. The header Back arrow has to count them. */
const buried = new Map<string, number>()

/** A sheet entry from before a refresh that the page is standing on now (no sheet is open for it). */
let stale: { token: string; idx: number; url: string } | null = null

function historyIndex(): number {
  const idx = (window.history.state as { idx?: unknown } | null)?.idx
  return typeof idx === 'number' ? idx : 0
}

function urlWithoutSheet(): string {
  return urlWithSheet(undefined)
}

function tokenOf(id: string): string {
  return PAGE_TOKEN + id
}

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

/**
 * Number of sheet entries in the history that the router does not count, used to work out how far "back to the dashboard" is: the entries of
 * open sheets, plus (from `arrivalIdx` up to here) entries a navigation from inside a sheet buried, plus one left by a sheet open at a refresh.
 */
export function sheetHistoryDepth(arrivalIdx = 0): number {
  const here = historyIndex()
  let count = stack.filter((e) => e.pushed).length
  for (const idx of buried.values()) if (idx >= arrivalIdx && idx < here) count++
  if (stale && currentSheetId() === stale.token) count++
  return count
}

/** An entry whose sheet has gone while something newer was on top of it. Back steps over it. */
function markDead(entry: Entry) {
  const token = tokenOf(entry.id)
  deadEntries.add(token)
  if (historyIndex() > entry.idx) buried.set(token, entry.idx)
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
  stack.forEach((e, i) => {
    const root = e.getRoot()
    setInert(root, e !== top)
    // Seen (src/index.css): a sheet under another is hidden, and one over another leaves the dimming to the first.
    root?.toggleAttribute('data-sheet-below', e !== top)
    root?.toggleAttribute('data-sheet-over', i > 0)
  })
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
  // Standing on the entry of a sheet that was open before a refresh: take it over instead of adding a second one.
  if (stale && currentSheetId() === stale.token) {
    how = 'replaceState'
    stale = null
  }
  window.history[how]({ ...base, [SHEET_STATE_KEY]: tokenOf(entry.id) }, '', urlWithSheet(entry.historyKey))
  entry.pushed = true
  entry.idx = historyIndex()
}

/** Give a sheet that stayed open its entry back, underneath a sheet it has just opened (the "discard changes?" question). */
function restoreSheetEntry(entry: Entry) {
  const above = stack.slice(stack.indexOf(entry) + 1).filter((e) => e.pushed)
  if (above.length === 1 && currentSheetId() === tokenOf(above[0].id)) {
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
function removeEntry(entry: Entry) {
  pendingBacks++
  queueMicrotask(() => {
    if (pendingBacks === 0) return // reset in the meantime
    pendingBacks--
    const heir = entry.placeholder ? stack.find((e) => !e.pushed && !e.done) : undefined
    if (heir && currentSheetId() === tokenOf(entry.id)) {
      pushSheetEntry(heir, 'replaceState')
      runQueue()
    } else if (currentSheetId() === tokenOf(entry.id)) startBack()
    else {
      markDead(entry)
      runQueue()
    }
  })
}

/** If Back has landed on a dead entry, keep going. */
function skipDeadEntry(): boolean {
  const token = currentSheetId()
  if (!token) return false
  // A token from before a refresh is as dead as one of ours whose sheet has gone.
  const known = deadEntries.delete(token)
  buried.delete(token)
  if (!known && (token.startsWith(PAGE_TOKEN) || token === stale?.token)) return false
  startBack()
  return true
}

/** Buried entries newer than where we are now are about to be overwritten: forget them. */
function pruneBuried() {
  const here = historyIndex()
  for (const [token, idx] of buried) if (idx > here) buried.delete(token)
}

/**
 * The first Back after a refresh with a sheet open lands on the same page without the sheet, which looks like nothing happened:
 * take one more step.
 */
function leaveStaleEntry(): boolean {
  if (!stale) return false
  const token = currentSheetId()
  // An older entry of the same refresh (two sheets were open): skipDeadEntry steps over it, and we are still not done.
  if (token && !token.startsWith(PAGE_TOKEN) && token !== stale.token) return false
  const samePage = !token && historyIndex() === stale.idx && urlWithoutSheet() === stale.url
  stale = null
  if (!samePage) return false
  startBack()
  return true
}

function onPopState() {
  pruneBuried()
  if (pendingBacks > 0) {
    pendingBacks--
    if (pendingBacks === 0 && backTimer) {
      clearTimeout(backTimer)
      backTimer = null
    }
    if (pendingBacks === 0 && (skipDeadEntry() || leaveStaleEntry())) return
    runQueue()
    return
  }
  if (leaveStaleEntry()) return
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

/** At start-up: note a sheet entry left over from before a refresh. Run once when this module loads (exported for tests). */
export function noteStaleSheetEntry() {
  if (typeof window === 'undefined') return
  const token = currentSheetId()
  if (!token || token.startsWith(PAGE_TOKEN)) return
  stale = { token, idx: historyIndex(), url: urlWithoutSheet() }
  ensureListening()
}

noteStaleSheetEntry()

// ---------------------------------------------------------------------------
// Register / release
// ---------------------------------------------------------------------------

/**
 * Registers an open sheet. Returns the function that releases it (call it when the sheet closes or unmounts).
 * Releasing from the UI (X, backdrop, Escape, a Save that closes) removes its history entry with `history.back()` when
 * it is still the newest one; a sheet that is not the newest leaves its entry behind, and Back steps over it.
 */
export function registerModal(reg: SheetRegistration): () => void {
  const entry: Entry = { ...reg, done: false, pushed: false, idx: 0 }
  stack.push(entry)
  lockScroll()
  applyInert()
  openListeners.forEach((l) => l())
  if (typeof window !== 'undefined') {
    ensureListening()
    whenHistoryIdle(() => {
      if (!entry.done && !entry.pushed) pushSheetEntry(entry)
    })
  }

  return () => {
    if (entry.done) return
    entry.done = true
    const index = stack.indexOf(entry)
    if (index >= 0) stack.splice(index, 1)
    unlockScroll()
    applyInert()
    openListeners.forEach((l) => l())
    if (typeof window === 'undefined') return
    if (entry.pushed) {
      entry.pushed = false
      if (currentSheetId() === tokenOf(entry.id)) whenHistoryIdle(() => removeEntry(entry))
      else markDead(entry)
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
  buried.clear()
  stale = null
  if (backTimer) clearTimeout(backTimer)
  backTimer = null
  if (typeof document !== 'undefined') {
    document.body.style.overflow = ''
    setInert(document.getElementById('root'), false)
  }
}
