// Render helpers for component and hook tests (W1-A harness, OPS-5).
// A test file that renders into a DOM starts with `// @vitest-environment happy-dom`
// (the default environment stays `node`, which keeps the other 180+ files fast).
import type { ReactElement, ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { render, renderHook, type RenderOptions, type RenderHookOptions } from '@testing-library/react'

/** A QueryClient that never retries and never garbage-collects mid-test, so a failure shows at once. */
export function makeTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity, staleTime: 0 },
      mutations: { retry: false },
    },
  })
}

interface ProviderOptions {
  queryClient?: QueryClient
  /** Where the router starts. */
  route?: string
}

export function makeWrapper({ queryClient = makeTestQueryClient(), route = '/' }: ProviderOptions = {}) {
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[route]}>{children}</MemoryRouter>
      </QueryClientProvider>
    )
  }
  return { Wrapper, queryClient }
}

export function renderWithProviders(ui: ReactElement, opts: ProviderOptions & Omit<RenderOptions, 'wrapper'> = {}) {
  const { queryClient, route, ...rest } = opts
  const { Wrapper, queryClient: qc } = makeWrapper({ queryClient, route })
  return { queryClient: qc, ...render(ui, { wrapper: Wrapper, ...rest }) }
}

export function renderHookWithProviders<Result, Props>(hook: (props: Props) => Result, opts: ProviderOptions & Omit<RenderHookOptions<Props>, 'wrapper'> = {}) {
  const { queryClient, route, ...rest } = opts
  const { Wrapper, queryClient: qc } = makeWrapper({ queryClient, route })
  return { queryClient: qc, ...renderHook(hook, { wrapper: Wrapper, ...rest }) }
}
