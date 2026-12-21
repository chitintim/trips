// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { SheetForm } from './SheetForm'

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

describe('SheetForm', () => {
  it('saves once when the person taps twice while the first save is still running', async () => {
    const gate = deferred()
    const onSubmit = vi.fn(() => gate.promise)
    render(
      <SheetForm onSubmit={onSubmit} submitLabel="Save">
        <input aria-label="Name" />
        <input aria-label="Note" />
      </SheetForm>
    )
    const form = screen.getByLabelText('Name').closest('form')!
    fireEvent.submit(form)
    fireEvent.submit(form)
    fireEvent.submit(form)
    expect(onSubmit).toHaveBeenCalledTimes(1)
    gate.resolve()
    await waitFor(() => {
      fireEvent.submit(form)
      expect(onSubmit).toHaveBeenCalledTimes(2)
    })
  })

  it('the Save button is a submit button, so the keyboard Go key and a tap both save', () => {
    render(
      <SheetForm onSubmit={() => {}} submitLabel="Save">
        <input aria-label="Name" />
      </SheetForm>
    )
    expect(screen.getByRole('button', { name: 'Save' }).getAttribute('type')).toBe('submit')
  })

  it('Cancel does not submit', () => {
    const onSubmit = vi.fn()
    const onCancel = vi.fn()
    render(
      <SheetForm onSubmit={onSubmit} onCancel={onCancel} submitLabel="Save">
        <input aria-label="Name" />
      </SheetForm>
    )
    const cancel = screen.getByRole('button', { name: 'Cancel' })
    expect(cancel.getAttribute('type')).toBe('button')
    fireEvent.click(cancel)
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('puts "next" on every field but the last, and "done" on the last', () => {
    render(
      <SheetForm onSubmit={() => {}} submitLabel="Save">
        <input aria-label="One" />
        <input aria-label="Two" />
        <input aria-label="Three" enterKeyHint="send" />
        <input aria-label="Four" />
      </SheetForm>
    )
    expect(screen.getByLabelText('One').getAttribute('enterkeyhint')).toBe('next')
    expect(screen.getByLabelText('Two').getAttribute('enterkeyhint')).toBe('next')
    expect(screen.getByLabelText('Three').getAttribute('enterkeyhint')).toBe('send')
    expect(screen.getByLabelText('Four').getAttribute('enterkeyhint')).toBe('done')
  })

  it('focuses the field only when the sheet has a single field', () => {
    const { unmount } = render(
      <SheetForm onSubmit={() => {}} submitLabel="Save">
        <input aria-label="Only" />
      </SheetForm>
    )
    expect(document.activeElement).toBe(screen.getByLabelText('Only'))
    unmount()
    render(
      <SheetForm onSubmit={() => {}} submitLabel="Save">
        <input aria-label="First" />
        <input aria-label="Second" />
      </SheetForm>
    )
    expect(document.activeElement).not.toBe(screen.getByLabelText('First'))
  })

  it('ignores submit while pending', () => {
    const onSubmit = vi.fn()
    render(
      <SheetForm onSubmit={onSubmit} submitLabel="Save" pending>
        <input aria-label="Name" />
      </SheetForm>
    )
    fireEvent.submit(screen.getByLabelText('Name').closest('form')!)
    expect(onSubmit).not.toHaveBeenCalled()
  })
})
