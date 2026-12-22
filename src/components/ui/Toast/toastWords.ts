import { friendlyError, looksTechnical } from '../../../lib/errors/friendlyError'

interface ToastText {
  type?: 'success' | 'error' | 'warning' | 'info'
  message: string
  description?: string
  duration?: number
}

/** Seconds a toast stays: an error needs time to be read and acted on, the rest are glanceable. */
export const TOAST_DURATION_MS = 5000
export const ERROR_TOAST_DURATION_MS = 10000

export function toastDuration(o: ToastText): number {
  return o.duration ?? (o.type === 'error' ? ERROR_TOAST_DURATION_MS : TOAST_DURATION_MS)
}

/**
 * The words an error toast shows. A description (or, when there is none, the message) that reads like a database, network or code message
 * is replaced by the plain sentence plus next step from friendlyError. Text a screen wrote for people is left exactly as it is.
 * Other kinds of toast are untouched.
 */
export function toastWords(o: ToastText): { message: string; description?: string } {
  if (o.type !== 'error') return { message: o.message, description: o.description }
  if (o.description && looksTechnical(o.description)) {
    return { message: o.message, description: friendlyError(o.description).message }
  }
  if (!o.description && looksTechnical(o.message)) {
    return { message: friendlyError(o.message).title, description: friendlyError(o.message).next || undefined }
  }
  return { message: o.message, description: o.description }
}
