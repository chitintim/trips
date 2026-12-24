// @vitest-environment happy-dom
// What the screens say about who sees an address and payment details, before and after the users column lockdown (lib/contactsLocked).
import { cleanup, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Route, Routes } from 'react-router-dom'

const day = vi.hoisted(() => ({ locked: false }))
vi.mock('../../lib/contactsLocked', () => ({
  get CONTACTS_LOCKED() {
    return day.locked
  },
}))
vi.mock('../../lib/supabase', async () => (await import('../../test/supabaseMock')).supabaseModule())
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }))
vi.mock('../../lib/queries', () => ({ useCurrentUserRow: () => ({ data: null }) }))

import { supabaseMock } from '../../test/supabaseMock'
import { renderWithProviders } from '../../test/renderWithProviders'
import { WhatOthersSee } from '../account/components/WhatOthersSee'
import { JoinTrip } from './JoinTrip'

afterEach(cleanup)

const join = async () => {
  supabaseMock.rpc.mockResolvedValue({ data: [{ trip_name: 'Alps', location: 'France', start_date: '2027-03-01', end_date: '2027-03-05', accent_seed: 'x', confirmed_count: 2, organizer_first_name: 'Sam', organizer_message: '**Pack** light' }], error: null })
  renderWithProviders(
    <Routes>
      <Route path="/join/:code" element={<JoinTrip />} />
    </Routes>,
    { route: '/join/abcd1234' }
  )
  await screen.findByText('Alps')
}

describe('who sees your address', () => {
  it('before the lockdown: the address is said to be for organisers, and payment details as they are', async () => {
    day.locked = false
    renderWithProviders(<WhatOthersSee onClose={() => {}} />)
    expect(screen.getByText('Your name and picture')).toBeTruthy()
    expect(screen.getByText('Organisers of your trips can also see your email address.')).toBeTruthy()
    expect(screen.getByText("How you'd like to be paid is shown to people who owe you. Others on a trip with you are able to read it.")).toBeTruthy()
    cleanup()
    await join()
    expect(screen.getByText('People on this trip can see your name and picture. Organisers can also see your email address.')).toBeTruthy()
    expect(screen.getByText('Pack light')).toBeTruthy()
  })

  it('after it', async () => {
    day.locked = true
    renderWithProviders(<WhatOthersSee onClose={() => {}} />)
    expect(screen.getByText('Your name and picture')).toBeTruthy()
    expect(screen.getByText('Organisers of your trips can also see your email address.')).toBeTruthy()
    expect(screen.getByText("How you'd like to be paid is shown to people who are paying you. Organisers and people who are going on a trip with you are able to read it.")).toBeTruthy()
    cleanup()
    await join()
    expect(screen.getByText('People on this trip can see your name and picture. Organisers can also see your email address.')).toBeTruthy()
  })
})
