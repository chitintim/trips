/** True when public/sw.js answered this page from the kept copy of the app: the server did not answer, so there is no point waiting for it again. */
export function startedFromKeptPage(): boolean {
  return typeof document !== 'undefined' && !!document.querySelector('meta[name="trips-kept-page"]')
}
