import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Modal, Button, Spinner, Banner, Icon } from '../../../components/ui'
import { useAuth } from '../../../hooks/useAuth'
import { uploadReceipt, ReceiptUploadError, RECEIPT_ACCEPT } from '../../../lib/receiptUpload'
import { useOnline } from '../../../lib/useOnline'
import { parseReceipt, describeScanFailure, isReceiptScanCancelled, RECEIPT_SCAN_TIMEOUT_MS } from '../../../lib/receiptParsing'
import { LazyExpenseEditor } from '../editor/LazyExpenseEditor'
import { addExpenseBlockedMessage, ADD_EXPENSE_LABEL, SCAN_RECEIPT_CHOICE } from './addExpenseEntry'
import { ReceiptScanContext } from './receiptScanContext'
import {
  initialQuickCaptureState, openScan, closeScan, startScan, uploaded, uploadFailed, parseSucceeded, parseFailed,
  timedOut, cancel, retry, enterManually, failureActions, readingSubstage, showsEditor, READING_COPY,
  type QuickCaptureState,
  chooseAgain,
  NO_SIGNAL_READ,
  NO_SIGNAL_UPLOAD,
  originalAttached,
  startAttachOriginal,
} from './quickCaptureState'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Trip } from '../../../types'

export interface QuickCaptureSheetProps {
  isOpen: boolean
  onClose: () => void
  trip: Trip
  participants: ParticipantWithUser[]
  allExpenses: ExpenseWithDetails[]
}

/**
 * Add expense: the one-screen form opens at once. Its receipt row opens the scan over it (take a photo, or choose a photo or
 * PDF). A scan uploads the file, runs parse-receipt and then shows the SAME form filled in with what was read. If the scan
 * fails, the sheet says why in plain words, offers Try again when that can help, and always offers to enter it yourself with
 * the photo attached to the form as it stands. All state transitions live in quickCaptureState.ts (pure, unit-tested).
 *
 * Remount this component with a fresh `key` every time it is opened so no previous capture's state leaks in.
 */
export function QuickCaptureSheet({ isOpen, onClose, trip, participants, allExpenses }: QuickCaptureSheetProps) {
  const { user } = useAuth()
  const cameraInputRef = useRef<HTMLInputElement>(null)
  const libraryInputRef = useRef<HTMLInputElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)

  // The ref always holds the latest state so async steps can apply the pure
  // transitions (which ignore results from a stale runId) without stale closures.
  const stateRef = useRef<QuickCaptureState>(enterManually(initialQuickCaptureState()))
  const [state, setStateRaw] = useState<QuickCaptureState>(stateRef.current)
  const update = useCallback((fn: (s: QuickCaptureState) => QuickCaptureState) => {
    const next = fn(stateRef.current)
    stateRef.current = next
    setStateRaw(next)
    return next
  }, [])

  /** The last scan read. The open form merges each new one into what is there (it is never remounted). */
  const [scanned, setScanned] = useState<{ path: string | null; parsed: QuickCaptureState['parsed'] } | null>(null)
  const [attachedPath, setAttachedPath] = useState<string | null>(null)

  const fileRef = useRef<File | null>(null)
  /** "Just attach it": upload the file and leave it unread. */
  const attachOnlyRef = useRef(false)
  const abortRef = useRef<AbortController | null>(null)
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [parseElapsedMs, setParseElapsedMs] = useState(0)

  const clearRunTimers = () => {
    if (timeoutRef.current) clearTimeout(timeoutRef.current)
    timeoutRef.current = null
  }
  const abortRun = () => {
    clearRunTimers()
    abortRef.current?.abort()
    abortRef.current = null
  }

  // Abort any in-flight scan on unmount.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => abortRun(), [])

  // Elapsed time of the parsing phase drives "Reading" -> "Checking the totals".
  const parsingPhase = state.stage === 'reading' && state.phase === 'parsing'
  useEffect(() => {
    if (!parsingPhase) {
      setParseElapsedMs(0)
      return
    }
    const startedAt = Date.now()
    const interval = setInterval(() => setParseElapsedMs(Date.now() - startedAt), 500)
    return () => clearInterval(interval)
  }, [parsingPhase, state.runId])

  // Focus the primary action of each new state.
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      bodyRef.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    })
    return () => cancelAnimationFrame(id)
  }, [state.stage])

  const runParse = async (runId: number, receiptPath: string) => {
    const controller = new AbortController()
    abortRef.current = controller
    clearRunTimers()
    timeoutRef.current = setTimeout(() => {
      // Mark the run as timed out first, so the abort below is ignored.
      update((s) => timedOut(s, runId))
      controller.abort()
    }, RECEIPT_SCAN_TIMEOUT_MS)
    try {
      const parsed = await parseReceipt(receiptPath, trip.id, { signal: controller.signal })
      const next = update((s) => parseSucceeded(s, runId, parsed))
      if (next.stage === 'success' && next.runId === runId) {
        setAttachedPath(null)
        setScanned({ path: next.receiptPath, parsed: next.parsed })
      }
    } catch (err) {
      // A user cancel or our own timeout is already reflected in state.
      if (isReceiptScanCancelled(err)) return
      const failure = describeScanFailure(err)
      update((s) => parseFailed(s, runId, navigator.onLine ? failure : { ...failure, message: NO_SIGNAL_READ, retryable: true }))
    } finally {
      if (abortRef.current === controller) {
        clearRunTimers()
        abortRef.current = null
      }
    }
  }

  /** A receipt that was not read: an earlier scan's items and notes are not its. */
  const attach = (path: string) => {
    setScanned(null)
    setAttachedPath(path)
  }

  const runUpload = async (runId: number, file: File, keepOriginal = false) => {
    if (!user) return
    try {
      const result = await uploadReceipt(file, user.id, undefined, { keepOriginal })
      if (stateRef.current.runId !== runId) return // cancelled while uploading
      if (keepOriginal || attachOnlyRef.current) {
        update((s) => originalAttached(s, runId, result.path))
        attach(result.path)
        return
      }
      update((s) => uploaded(s, runId, result.path))
      await runParse(runId, result.path)
    } catch (err) {
      const retryable = err instanceof ReceiptUploadError ? err.retryable : true
      const message = err instanceof ReceiptUploadError ? err.message : "We couldn't upload the photo. Check your connection and try again."
      // With no signal, that is what stopped it, whatever the upload said.
      const lost = !navigator.onLine
      update((s) => uploadFailed(s, runId, { message: lost ? NO_SIGNAL_UPLOAD : message, retryable: lost || retryable, keepOriginal: !lost && err instanceof ReceiptUploadError && err.canKeepOriginal }))
    }
  }

  const handleFilePicked = (file: File) => {
    if (!user) return
    fileRef.current = file
    const next = update(startScan)
    void runUpload(next.runId, file)
  }

  const handleRetry = () => {
    const next = update(retry)
    if (next.stage !== 'reading') return
    if (next.receiptPath) void runParse(next.runId, next.receiptPath)
    else if (fileRef.current) void runUpload(next.runId, fileRef.current)
  }

  const handleAttachOriginal = () => {
    const file = fileRef.current
    if (!file) return
    const next = update(startAttachOriginal)
    if (next.stage === 'reading') void runUpload(next.runId, file, true)
  }

  const handleCancel = () => {
    abortRun()
    update(cancel)
  }

  const resetAndClose = () => {
    abortRun()
    fileRef.current = null
    update(() => initialQuickCaptureState())
    onClose()
  }

  const closeScanSheet = () => {
    abortRun()
    update(closeScan)
  }

  const handleEnterYourself = () => {
    const next = update(enterManually)
    if (next.receiptPath) attach(next.receiptPath)
  }

  const onScan = useCallback(() => void update(openScan), [update])
  const receiptScan = useMemo(() => ({ onScan, attachedPath }), [onScan, attachedPath])

  const pick = (input: React.RefObject<HTMLInputElement | null>, attachOnly = false) => {
    attachOnlyRef.current = attachOnly
    input.current?.click()
  }

  const onInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = '' // lets the same file be picked again after a failure
    if (file) handleFilePicked(file)
  }

  const blockedMessage = addExpenseBlockedMessage(trip)
  const online = useOnline()

  const substage = readingSubstage(state, parseElapsedMs)
  const actions = failureActions(state)

  if (blockedMessage) {
    return (
      <Modal isOpen={isOpen} onClose={resetAndClose} title={ADD_EXPENSE_LABEL} size="sm">
        <Banner tone="warn">{blockedMessage}</Banner>
      </Modal>
    )
  }

  const scanSheet = !showsEditor(state) && (
    <Modal isOpen={isOpen} onClose={closeScanSheet} title={SCAN_RECEIPT_CHOICE.label} size="sm">
      <div ref={bodyRef}>
        {state.stage === 'choose' && (
          <div className="space-y-3">
            <input
              ref={cameraInputRef}
              type="file"
              accept={RECEIPT_ACCEPT}
              capture="environment"
              className="hidden"
              tabIndex={-1}
              aria-hidden="true"
              onChange={onInputChange}
            />
            <input
              ref={libraryInputRef}
              type="file"
              accept={RECEIPT_ACCEPT}
              className="hidden"
              tabIndex={-1}
              aria-hidden="true"
              onChange={onInputChange}
            />
            <p className="text-body text-[var(--text-secondary)]">{SCAN_RECEIPT_CHOICE.hint}.</p>
            {!online && (
              // Not a live region: the sheet's own strip has just said "No signal", and one message about it is enough.
              <p className="text-body text-[var(--text-primary)]">
                Needs signal. What you typed is kept.
              </p>
            )}
            <Button fullWidth write data-autofocus onClick={() => pick(cameraInputRef)} leftIcon={<Icon name="camera" />}>
              Take a photo
            </Button>
            <Button variant="secondary" fullWidth write onClick={() => pick(libraryInputRef)} leftIcon={<Icon name="image" />}>
              Choose a photo or PDF
            </Button>
            <Button variant="quiet" fullWidth write onClick={() => pick(libraryInputRef, true)}>
              Just attach it
            </Button>
          </div>
        )}

        {state.stage === 'reading' && (
          <div className="flex flex-col items-center justify-center py-8 gap-3">
            <Spinner size="lg" />
            <p role="status" aria-live="polite" className="text-body text-[var(--text-secondary)]">
              {READING_COPY[substage]}
            </p>
            {state.phase === 'parsing' && parseElapsedMs > 5000 && (
              <p className="text-meta text-[var(--text-muted)] tabular-nums" aria-hidden="true">
                {Math.floor(parseElapsedMs / 1000)}s
              </p>
            )}
            <Button variant="secondary" data-autofocus onClick={handleCancel}>
              {attachOnlyRef.current ? 'Stop uploading' : 'Stop reading'}
            </Button>
          </div>
        )}

        {state.stage === 'failed' && state.failure && (
          <div className="space-y-4">
            <Banner tone="warn" role="alert">{state.failure.message}</Banner>
            <div className="space-y-2">
              {actions.retry && (
                <Button fullWidth write data-autofocus onClick={handleRetry}>
                  Try again
                </Button>
              )}
              <Button
                variant={actions.retry ? 'secondary' : 'primary'}
                fullWidth
                data-autofocus={actions.retry ? undefined : true}
                onClick={handleEnterYourself}
              >
                Enter it yourself instead
              </Button>
              {state.failure.code === 'upload' && (
                <Button variant="quiet" fullWidth onClick={() => update(chooseAgain)}>
                  Choose a different photo
                </Button>
              )}
              {state.failure.keepOriginal && (
                <>
                  <Button variant="quiet" fullWidth onClick={handleAttachOriginal}>
                    Attach the original photo
                  </Button>
                  <p className="text-center text-meta text-[var(--text-muted)]">It can't be read for you, and some phones and computers can't show it.</p>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </Modal>
  )

  // one-primary: the scan sheet's states are never on screen together.
  return (
    <ReceiptScanContext.Provider value={receiptScan}>
      <LazyExpenseEditor
        isOpen={isOpen}
        onClose={resetAndClose}
        trip={trip}
        participants={participants}
        allExpenses={allExpenses}
        draftOwnerId={user?.id}
        initialReceiptPath={scanned?.path ?? null}
        initialParsedData={scanned?.parsed ?? null}
        initialParsedReceipt={scanned?.parsed?.v2?.receipt ?? null}
      />
      {scanSheet}
    </ReceiptScanContext.Provider>
  )
}
