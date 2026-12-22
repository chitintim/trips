// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { SheetForm } from './SheetForm'
import { Modal } from '../Modal'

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

  it('draws no Cancel button: the sheet\'s X does that', () => {
    render(
      <SheetForm onSubmit={() => {}} onCancel={() => {}} cancelLabel="Never mind" submitLabel="Save">
        <input aria-label="Name" />
      </SheetForm>
    )
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })

  it('in a sheet, puts the full-width button in the pinned footer, with anything extra under it', () => {
    const onSubmit = vi.fn()
    render(
      <Modal isOpen onClose={() => {}} title="Sheet">
        <SheetForm onSubmit={onSubmit} submitLabel="Save" extraActions={<button type="button">Delete</button>}>
          <input aria-label="Name" />
        </SheetForm>
      </Modal>
    )
    const save = screen.getByRole('button', { name: 'Save' })
    const footer = save.closest('[data-sheet-footer]') as HTMLElement
    expect(footer.hidden).toBe(false)
    expect(footer.className).toContain('border-t')
    expect(footer.className).toContain('safe-area-inset-bottom')
    expect(save.className).toContain('w-full')
    expect(save.compareDocumentPosition(screen.getByRole('button', { name: 'Delete' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const form = screen.getByLabelText('Name').closest('form')!
    expect(form.contains(save)).toBe(false)
    expect(save.getAttribute('form')).toBe(form.id)
    fireEvent.click(save)
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })

  it('leaves a sheet without a form with no footer', () => {
    render(
      <Modal isOpen onClose={() => {}} title="Sheet">
        <p>Words</p>
      </Modal>
    )
    expect(document.querySelector<HTMLElement>('[data-sheet-footer]')!.hidden).toBe(true)
  })

  it.each(['sheet', 'page'])('%s: with something missing, neither a tap nor Enter saves; the words and the field say why', (where) => {
    const onSubmit = vi.fn()
    const form = (
      <SheetForm onSubmit={onSubmit} submitLabel="Save" missing={{ text: 'Add an amount.', field: 'amount' }}>
        <input id="amount" aria-label="Amount" />
        <input aria-label="Note" />
      </SheetForm>
    )
    render(
      where === 'sheet' ? (
        <Modal isOpen onClose={() => {}} title="Sheet">
          {form}
        </Modal>
      ) : (
        form
      )
    )
    // Enter submits the form without the button having been tapped.
    fireEvent.submit(screen.getByLabelText('Note').closest('form')!)
    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toBe('Add an amount.')
    expect(document.activeElement).toBe(screen.getByLabelText('Amount'))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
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
