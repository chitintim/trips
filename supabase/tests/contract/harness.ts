/** Shared by the case files: run a real React Query hook, and refuse any call that failed (even one the app swallows). */
import { createElement, type ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook } from '@testing-library/react'
import { expect } from 'vitest'
import { sb } from './world'

export const queryClient = () => new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })

export function render<T>(use: () => T, client = queryClient()) {
  return renderHook(use, { wrapper: ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children) })
}

/** `mutate(() => useX(tripId), vars)`: the hook's own mutationFn, onSuccess and onError, as a button press runs them. */
export async function mutate<V, R>(use: () => { mutateAsync: (v: V) => Promise<R> }, vars: V): Promise<R> {
  const h = render(use)
  try {
    let out!: R
    await act(async () => { out = await h.result.current.mutateAsync(vars) })
    return out
  } finally {
    cleanup()
  }
}

export function noFailures() {
  expect(sb.failures.map((c) => `${c.kind} ${c.name} ${c.op ?? ''}: ${c.error!.code} ${c.error!.message}`)).toEqual([])
}

/** A call the database is meant to refuse: the refusal is checked and then taken off the failure list. */
export async function refused(run: () => Promise<unknown>, hint: string) {
  await expect(run()).rejects.toMatchObject({ hint })
  sb.calls = sb.calls.filter((c) => c.error?.hint !== hint)
}
