import { describe, expect, it } from 'vitest'
import { rsvpModule } from './rsvp'
import type { LiveData } from './types'

describe("the assistant's reply card", () => {
  it('says what the reply sheet says, and none of the four old terms', () => {
    const live = { userId: 'u', participants: [], trip: { confirmation_enabled: true } } as unknown as LiveData
    const view = rsvpModule.view({ params: { answer: 'in', status: 'confirmed', user_id: 'u' }, basis: {}, status: 'proposed' } as never, live)
    expect(view.notes).toEqual(["You stay responsible for your share of what's booked for you, even if you drop out."])
  })
})
