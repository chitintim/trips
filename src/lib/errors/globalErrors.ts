/**
 * Browser noise that is not an app bug and would only fill the error log: the ResizeObserver "loop" notices, errors thrown inside a
 * browser extension or another site's script (the browser reports those as a bare "Script error."), and cancelled requests.
 */
const IGNORED = [
  /^script error\.?$/i,
  /resizeobserver loop/i,
  /^(the user aborted a request|the operation was aborted|aborted|cancelled|canceled)\.?$/i,
  /non-error promise rejection captured/i,
]

export function shouldIgnoreGlobalError(message: string | null | undefined): boolean {
  const m = (message ?? '').trim()
  if (!m) return false
  return IGNORED.some((re) => re.test(m))
}
