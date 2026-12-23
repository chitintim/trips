import { copyText } from './copyText'

export type ShareOutcome = 'shared' | 'copied' | 'dismissed' | 'failed'

/** Whether this browser has the phone's own share sheet. */
export const canShare = (): boolean => typeof navigator !== 'undefined' && typeof navigator.share === 'function'

/**
 * Hand a message to the phone's share sheet, or copy it where there is none. Call it straight from a tap. Put any link inside `text`: some apps drop
 * a separate `url`. Closing the share sheet is `dismissed`, not an error, and copies nothing.
 */
export async function shareText(text: string, title?: string): Promise<ShareOutcome> {
  if (canShare()) {
    try {
      await navigator.share({ text, ...(title && { title }) })
      return 'shared'
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return 'dismissed'
    }
  }
  return (await copyText(text)) ? 'copied' : 'failed'
}
