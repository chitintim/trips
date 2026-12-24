/**
 * What a screen shows for the data it needs (review 143 item 10): an error ONLY when there is no data to show. Saved data with a failed or
 * waiting refresh is shown as it is. Pass only what the screen cannot do without.
 */
export type LoadView = 'ready' | 'loading' | 'failed'

export function loadView(...queries: ReadonlyArray<{ data: unknown; isError: boolean; fetchStatus?: string }>): LoadView {
  const missing = queries.filter((q) => q.data === undefined)
  if (missing.length === 0) return 'ready'
  return missing.some((q) => q.isError || q.fetchStatus === 'paused') ? 'failed' : 'loading'
}
