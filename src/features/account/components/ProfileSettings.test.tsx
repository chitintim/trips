// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ProfileSettings } from './ProfileSettings'
import { saveEmailSwitch, saveTimeZone } from '../lib/profileWrites'

const own = vi.hoisted(() => ({ full: true }))
vi.mock('../../../lib/queries/myProfile', () => ({ fetchMyProfile: async () => ({ row: { id: 'me', time_zone: 'Asia/Tokyo', time_zone_manual: true }, full: own.full }) }))

const choices = vi.hoisted(() => ({ split: false, personal: true, setPersonal: vi.fn(async () => {}), setReminders: vi.fn(async () => {}) }))
vi.mock('../../../lib/queries/useEmailChoices', () => ({ useEmailChoices: () => choices }))
vi.mock('../lib/profileWrites', () => ({ saveEmailSwitch: vi.fn(async () => ({ error: null })), saveTimeZone: vi.fn() }))
vi.mock('../../people/lib/useSetRemindersMuted', () => ({ useSetRemindersMuted: () => vi.fn() }))
vi.mock('../../../lib/supabase', () => {
  const q: Record<string, unknown> = {}
  q.select = q.eq = q.order = () => q
  q.maybeSingle = async () => ({ data: null, error: null })
  q.then = (ok: (v: unknown) => unknown) => ok({ data: [], error: null })
  return { supabase: { from: () => q } }
})

const open = (emailsOn: boolean | null = true) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ProfileSettings userId="me" emailsOn={emailsOn ?? undefined} onChanged={() => {}} />
    </QueryClientProvider>,
  )

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(choices, { split: false, personal: true })
  own.full = true
})
afterEach(cleanup)

describe('the email switches', () => {
  it('one switch on a server with one: it says everything it stops', () => {
    open()
    expect(screen.getAllByRole('checkbox')).toHaveLength(1)
    expect(screen.getByRole('checkbox', { name: /^All emails from Trips/ })).toBeTruthy()
    expect(screen.getByText("Without these you won't hear when somebody sends you money, when there's a receipt to look at, or when you're offered a place. Sign-in emails always come.")).toBeTruthy()
  })

  it('two switches once the server has them, with a warning only while the money and places one is off', async () => {
    choices.split = true
    open()
    expect(screen.getAllByRole('checkbox')).toHaveLength(2)
    expect(screen.getByRole('checkbox', { name: /^Reminders One email a day at most, about 08:00\./ })).toBeTruthy()
    const money = screen.getByRole('checkbox', { name: /^My money and my place When somebody sends you money, when there's a receipt to look at, and when you're offered a place\./ })
    const warning = 'With these off, look in the app now and then: a place offer runs out after two days.'
    expect(screen.queryByText(warning)).toBeNull()
    fireEvent.click(money)
    expect(await screen.findByText(warning)).toBeTruthy()
    expect(choices.setPersonal).toHaveBeenCalledWith(false)
  })
})

describe('what the profile writes', () => {
  it('with two switches, "Reminders" changes the reminders alone and never writes the old column', async () => {
    choices.split = true
    open()
    fireEvent.click(screen.getByRole('checkbox', { name: /^Reminders .*Messages from organisers come in it\./ }))
    await screen.findByText('Saved')
    expect(choices.setReminders).toHaveBeenCalledWith(false)
    expect(choices.setPersonal).not.toHaveBeenCalled()
    expect(saveEmailSwitch).not.toHaveBeenCalled()
  })

  it('with one switch it writes directly, as its words say', () => {
    open()
    fireEvent.click(screen.getByRole('checkbox', { name: /^All emails from Trips/ }))
    expect(saveEmailSwitch).toHaveBeenCalledWith('me', false)
  })

  it('offers no switch and no time zone for a row it could not read, so nothing can be saved over either', async () => {
    own.full = false
    open(null)
    expect(await screen.findByText("We can't show your email settings just now. Try again later.")).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(saveEmailSwitch).not.toHaveBeenCalled()
    expect(saveTimeZone).not.toHaveBeenCalled()
  })

  it('draws the zone kept on your own row', async () => {
    open()
    expect((await screen.findByRole('combobox', { name: 'Time zone' }) as HTMLSelectElement).value).toBe('Asia/Tokyo')
  })
})
