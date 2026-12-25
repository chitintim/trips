// @vitest-environment happy-dom
// Review 170 S2: a record is "being saved" from its start until the trip's payments have been read again; a refused one is over at once.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import { queryKeys } from './queryKeys'
import { startSaving, useSavingPayment } from './moneySaving'

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  let answer: () => void = () => undefined
  let reads = 0
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const hook = renderHook(() => useSavingPayment('t'), { wrapper })
  const watch = async () => {
    const { QueryObserver } = await import('@tanstack/react-query')
    new QueryObserver(client, { queryKey: queryKeys.settlements('t'), queryFn: () => (reads++ === 0 ? Promise.resolve(1) : new Promise<number>((r) => (answer = () => r(2)))) }).subscribe(() => undefined)
    await waitFor(() => expect(client.getQueryData(queryKeys.settlements('t'))).toBe(1))
  }
  return { client, hook, watch, answer: () => answer() }
}

describe('a payment being saved', () => {
  it('lasts until the payments have been read again', async () => {
    const { client, hook, watch, answer } = setup()
    await watch()
    let saved!: (recorded: boolean) => void
    act(() => void (saved = startSaving(client, 't')))
    expect(hook.result.current).toBe(true)
    await act(async () => saved(true))
    expect(hook.result.current).toBe(true)
    await act(async () => answer())
    await waitFor(() => expect(hook.result.current).toBe(false))
  })

  it('is over at once when the write was refused, however slow the re-read is', async () => {
    const { client, hook, watch } = setup()
    await watch()
    let saved!: (recorded: boolean) => void
    act(() => void (saved = startSaving(client, 't')))
    await act(async () => saved(false))
    expect(hook.result.current).toBe(false)
  })
})
