// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { TripRoute } from './TripRoute'
import { useTripGone } from '../features/trip-lifecycle/lib/tripGone'
import { dropCopy } from '../lib/offline/store'

vi.mock('../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))
vi.mock('../lib/offline/store', () => ({ dropCopy: vi.fn() }))

afterEach(cleanup)

const ID = '00000000-0000-4000-8000-000000000001'
const read = vi.fn(async () => ({ name: 'Made-up trip' }))

function Screen() {
  const gone = useTripGone()
  const { data } = useQuery({ queryKey: ['trip', ID, 'detail'], queryFn: read })
  return <button onClick={gone}>Leave {data?.name}</button>
}

function show(path: string, client = new QueryClient()) {
  read.mockClear()
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/" element={<p>Your trips</p>} />
          <Route path="/:tripId/:space?" element={<TripRoute><Screen /></TripRoute>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
  return client
}

describe('TripRoute', () => {
  it.each(['/abc', '/abc/money', `/${ID}x`])('%s is "not found" and nothing under it is mounted', async (path) => {
    show(path)
    expect(screen.getByText("We can't find this trip")).toBeTruthy()
    expect(read).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Back to your trips' }))
    expect(await screen.findByText('Your trips')).toBeTruthy()
  })

  it('once the trip is gone: takes the screen down, forgets the trip without reading it again, and lands on the list', async () => {
    const client = new QueryClient()
    client.setQueryData(['chatAvailability', ID], {})
    client.setQueryData(['trip', 'another', 'detail'], {})
    show(`/${ID}`, client)
    fireEvent.click(await screen.findByRole('button', { name: 'Leave Made-up trip' }))
    expect(await screen.findByText('Your trips')).toBeTruthy()
    expect(client.getQueryData(['trip', ID, 'detail'])).toBeUndefined()
    expect(client.getQueryData(['chatAvailability', ID])).toBeUndefined()
    expect(client.getQueryData(['trip', 'another', 'detail'])).toBeDefined()
    expect(dropCopy).toHaveBeenCalledWith('u1', ID)
    expect(read).toHaveBeenCalledTimes(1)
  })
})
