import { looksLikeWebAddress, safeExternalUrl, withScheme } from '../../../lib/externalLink'
import { readableTitle } from '../../../lib/readableTitle'
import { useEffect, useRef, useState } from 'react'
import { Modal, Banner, Button, Input, useToast, ConfirmDiscardSheet } from '../../../components/ui'
import { supabase } from '../../../lib/supabase'
import { useUnsavedChangesGuard } from '../../../lib/forms'
import { formatMoney } from '../../../lib/money'
import type { IngestResult, OptionDraft } from '../../../shared/contracts'
import { ingestFailureReason } from '../lib/ingestError'

const NOT_A_LINK = "That isn't a web address. Try one like www.example.com."

/** The address as it will be kept ("www.villa.com" -> "https://www.villa.com/"), or null when the text is not a web address. */
const webAddress = (text: string) => (looksLikeWebAddress(withScheme(text)) ? safeExternalUrl(text) : null)

interface PasteALinkSheetProps {
  isOpen: boolean
  onClose: () => void
  tripId: string
  /** Called with the extracted option draft once the user approves it — the caller opens OptionEditorSheet pre-filled for final review/section choice. */
  onApproved: (draft: OptionDraft) => void
  /**
   * A link already typed or pasted in the Add form's title field. When given, the sheet opens with it filled in
   * and pulls the details straight away; the review-before-use step is unchanged.
   */
  initialUrl?: string
}

/**
 * Paste-a-link option creation (plan §7/§9): a URL goes to the shared
 * `ingest` edge function, which classifies + extracts. For "option"
 * classification specifically, the function returns the draft directly
 * (no ai_proposals row — see supabase/functions/ingest/index.ts) since
 * creating an option needs a section_id the ingest call doesn't have; we
 * show it as a review card and let the user pick a section + confirm via
 * OptionEditorSheet, which is where the actual create_option write happens
 * under their own JWT.
 *
 * The function may be unreachable in local dev (no Anthropic key
 * configured, function not served, network error) — this degrades
 * gracefully to a toast + manual entry instead of blocking the flow.
 */
export function PasteALinkSheet({ isOpen, onClose, tripId, onApproved, initialUrl }: PasteALinkSheetProps) {
  const { showToast } = useToast()
  const [url, setUrl] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [linkError, setLinkError] = useState('')
  const [preview, setPreview] = useState<OptionDraft | null>(null)
  const [nonOptionWarning, setNonOptionWarning] = useState<string | null>(null)

  const reset = () => {
    setUrl('')
    setLoading(false)
    setError(null)
    setLinkError('')
    setPreview(null)
    setNonOptionWarning(null)
  }

  const closeAndReset = () => {
    reset()
    onClose()
  }

  const isDirty = url.trim().length > 0
  const { confirmClose, guardProps } = useUnsavedChangesGuard(isOpen && isDirty)
  const handleClose = () => confirmClose(closeAndReset)

  const handleFetch = async (override?: string) => {
    const target = webAddress(override ?? url)
    if (!target) {
      setLinkError(NOT_A_LINK)
      return
    }
    setLoading(true)
    setError(null)
    setPreview(null)
    setNonOptionWarning(null)

    try {
      const { data, error: invokeError } = await supabase.functions.invoke('ingest', {
        body: { trip_id: tripId, url: target },
      })

      if (invokeError) throw invokeError
      if (!data?.success) throw new Error(data?.error || "Couldn't read that link")

      const result = data.result as IngestResult
      if (result.classification === 'option') {
        setPreview(result.option)
      } else {
        setNonOptionWarning(
          `This looks like a ${result.classification}, not something to choose between. You can still type it in yourself.`
        )
      }
    } catch (err) {
      // The function says why in plain words (a page it could not read, a daily limit, being busy); show that, then the way out.
      const reason = await ingestFailureReason(err)
      setError(reason ? `${reason.replace(/[.!?]*$/, '.')} You can still type the details in yourself.` : 'Couldn’t read that link. You can still type the details in yourself.')
      showToast({
        type: 'warning',
        message: 'Couldn’t read that link',
        description: reason ?? 'Type the details in yourself instead.',
      })
    } finally {
      setLoading(false)
    }
  }

  // Opened from a pasted link: fill it in and pull the details once per opening.
  const autoFetchedFor = useRef<string | null>(null)
  useEffect(() => {
    if (!isOpen) {
      autoFetchedFor.current = null
      return
    }
    const link = initialUrl?.trim()
    if (!link || autoFetchedFor.current === link) return
    autoFetchedFor.current = link
    setUrl(link)
    void handleFetch(link)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialUrl])

  const handleApprove = () => {
    if (!preview) return
    onApproved(preview)
    reset()
  }

  const handleManualFallback = () => {
    onApproved({ title: '', description: null, price: null, currency: null, price_type: null, place_name: null, place_url: webAddress(url), image_url: null })
    reset()
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      size="md"
      title="Pull details from a link"
      footer={
        preview ? (
          <Button fullWidth onClick={handleApprove}>
            Use these details
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-4">
        <p className="text-body text-[var(--text-secondary)]">
          Paste an Airbnb, Booking.com, restaurant, or Google Maps link. We’ll try to pull out the title, price and
          place for you to check before anything is used.
        </p>

        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (!loading && url.trim()) void handleFetch()
          }}
        >
          <Input
            id="paste-link"
            // Not type="url": the browser's own check would refuse "www.villa.com" before ours runs.
            type="text"
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            error={linkError || undefined}
            aria-label="Link"
            enterKeyHint="go"
            autoComplete="off"
            value={url}
            onChange={(e) => {
              setLinkError('')
              setUrl(e.target.value)
            }}
            placeholder="https://..."
            fullWidth
            autoFocus
          />
          <Button type="submit" variant={preview ? 'secondary' : 'primary'} isLoading={loading} missing={url.trim() ? null : { text: 'Paste a link first.', field: 'paste-link' }}>
            Fetch
          </Button>
        </form>

        {error && (
          <Banner
            tone="warn"
            action={
              <Button type="button" size="sm" variant="secondary" onClick={handleManualFallback}>
                Type it in
              </Button>
            }
          >
            {error}
          </Banner>
        )}

        {nonOptionWarning && <Banner tone="warn">{nonOptionWarning}</Banner>}

        {preview && (
          <div className="space-y-2 rounded-card bg-[var(--surface-sunken)] p-4">
            <p className="text-meta text-[var(--text-muted)]">Check before using</p>
            <p className="break-words text-body font-semibold text-[var(--text-primary)]">{readableTitle(preview.title).text}</p>
            {preview.description && <p className="break-words text-body text-[var(--text-secondary)]">{preview.description}</p>}
            {preview.price != null && (
              <p className="text-body tabular-nums text-[var(--text-primary)]">{preview.currency ? formatMoney(preview.price, preview.currency) : preview.price}</p>
            )}
            {preview.place_name && <p className="break-words text-meta text-[var(--text-muted)]">{preview.place_name}</p>}
          </div>
        )}
      </div>

      <ConfirmDiscardSheet isOpen={guardProps.showConfirm} onKeep={guardProps.onKeep} onDiscard={guardProps.onDiscard} />
    </Modal>
  )
}
