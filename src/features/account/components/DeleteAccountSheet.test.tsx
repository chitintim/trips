// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach } from 'vitest'

vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())
import { resetSupabaseMock, supabaseMock } from '../../../test/supabaseMock'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { DeleteAccountSheet } from './DeleteAccountSheet'
import { blockerText } from '../lib/accountApi'

afterEach(cleanup)
beforeEach(resetSupabaseMock)

const answers = (data: unknown) => supabaseMock.rpc.mockResolvedValue({ data, error: null, status: 200 })
const type = (text: string) => fireEvent.change(screen.getByLabelText(/to confirm/), { target: { value: text } })
const button = () => screen.getByRole('button', { name: 'Delete my account' }) as HTMLButtonElement

describe('DeleteAccountSheet', () => {
  it('explains what stops it, in plain words, and offers no way past', async () => {
    answers({
      deleted: false,
      blockers: [
        { kind: 'balance', trip_name: 'Japow 2027', amount_minor: -1250, currency: 'GBP' },
        { kind: 'last_organiser', trip_name: 'Sicily' },
      ],
    })
    renderWithProviders(<DeleteAccountSheet onClose={() => {}} />)
    expect(await screen.findByText(/You still owe £12\.50 on Japow 2027/)).toBeTruthy()
    expect(screen.getByText(/only organiser of Sicily/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Delete my account' })).toBeNull()
  })

  it('needs the phrase, says what happens, then deletes once and leaves', async () => {
    answers({ deleted: false, blockers: [] })
    supabaseMock.functions.invoke.mockResolvedValue({ data: { success: true }, error: null })
    const left = vi.fn(async () => {})
    renderWithProviders(<DeleteAccountSheet onClose={() => {}} onDeleted={left} />)
    expect(await screen.findByText(/your name becomes “Deleted member”/)).toBeTruthy()
    expect(screen.getByText(/nobody’s balance changes/)).toBeTruthy()
    expect(button().disabled).toBe(false)
    type('delete my')
    fireEvent.click(button())
    fireEvent.submit(document.querySelector('form')!)
    expect(screen.getByText('Type the words above to confirm.')).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByLabelText(/to confirm/))
    expect(supabaseMock.functions.invoke).not.toHaveBeenCalled()
    type('Delete my account')
    fireEvent.click(button())
    fireEvent.submit(document.querySelector('form')!)
    await waitFor(() => expect(left).toHaveBeenCalledTimes(1))
    expect(supabaseMock.functions.invoke).toHaveBeenCalledTimes(1)
    expect(supabaseMock.functions.invoke).toHaveBeenCalledWith('delete-account', { body: { action: 'delete_me', confirm: 'delete my account' } })
  })

  it('says what stays, what happens to trips they organise, and how to get past a block', async () => {
    answers({ deleted: false, blockers: [] })
    renderWithProviders(<DeleteAccountSheet onClose={() => {}} />)
    expect(await screen.findByText(/Comments and notes you wrote on trips stay/)).toBeTruthy()
    expect(screen.getByText(/make someone else an organiser first, or archive or delete the trip/)).toBeTruthy()
    expect(blockerText({ kind: 'balance', trip_name: 'Sicily', amount_minor: -100, currency: 'GBP', archived: true })).toMatch(/unarchive/)
    expect(blockerText({ kind: 'open_payment', trip_name: 'Sicily' })).toMatch(/isn't confirmed yet/)
  })

  it('shows the server answer when it is unfinished and lets the person press again', async () => {
    answers({ deleted: false, blockers: [] })
    const context = new Response(JSON.stringify({ success: false, error: 'Press delete again to finish.' }), { status: 502 })
    supabaseMock.functions.invoke.mockResolvedValue({ data: null, error: { context } })
    renderWithProviders(<DeleteAccountSheet onClose={() => {}} onDeleted={async () => {}} />)
    await screen.findByLabelText(/to confirm/)
    type('delete my account')
    fireEvent.click(button())
    expect(await screen.findByText('Press delete again to finish.')).toBeTruthy()
    expect(button().disabled).toBe(false)
  })

  it('leaves when the server says this device is no longer signed in (the reply to a finished deletion was lost)', async () => {
    answers({ deleted: false, blockers: [] })
    const context = new Response(JSON.stringify({ success: false, error: 'Sign in again.' }), { status: 401 })
    supabaseMock.functions.invoke.mockResolvedValue({ data: null, error: { context } })
    const left = vi.fn(async () => {})
    renderWithProviders(<DeleteAccountSheet onClose={() => {}} onDeleted={left} />)
    await screen.findByLabelText(/to confirm/)
    type('delete my account')
    fireEvent.click(button())
    await waitFor(() => expect(left).toHaveBeenCalledTimes(1))
  })
})
