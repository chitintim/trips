// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { Button, DataList, Modal, SheetDone, SheetForm } from '.'
import { linkName } from '../../lib/readableTitle'

describe('a main button while something is missing', () => {
  it('is tonal, not filled and not disabled, and filled once complete; it stays the same element', () => {
    const { rerender } = render(<Button missing={{ text: 'Add an amount.' }}>Add expense</Button>)
    const button = screen.getByRole('button') as HTMLButtonElement
    expect(button.hasAttribute('data-tonal')).toBe(true)
    expect(button.className).toContain('bg-[var(--action-soft)]')
    expect(button.className).not.toContain('bg-[var(--action)]')
    expect(button.disabled).toBe(false)
    expect(screen.getByText('Add an amount.')).toBeTruthy()
    rerender(<Button missing={null}>Add expense</Button>)
    expect(screen.getByRole('button')).toBe(button)
    expect(button.hasAttribute('data-tonal')).toBe(false)
    expect(button.className).toContain('bg-[var(--action)]')
  })
})

it('a sheet that cannot be undone has Cancel; an ordinary form does not', () => {
  const onCancel = vi.fn()
  const { unmount } = render(<SheetForm submitLabel="Delete" submitVariant="danger" onSubmit={() => {}} onCancel={onCancel}>x</SheetForm>)
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(onCancel).toHaveBeenCalledTimes(1)
  unmount()
  render(<SheetForm submitLabel="Save" onSubmit={() => {}} onCancel={onCancel}>x</SheetForm>)
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
})

it('Done sits in the pinned footer and closes', () => {
  const close = vi.fn()
  render(<Modal isOpen onClose={close} title="Ideas"><SheetDone onDone={close} /></Modal>)
  const done = screen.getByRole('button', { name: 'Done' })
  expect(done.closest('[data-sheet-footer]')).not.toBeNull()
  fireEvent.click(done)
  expect(close).toHaveBeenCalledTimes(1)
})

it('a block column starts at the left on a phone', () => {
  render(<DataList label="L" rowKey={(r) => r.a} rows={[{ a: 'x' }]} columns={[{ key: 't', header: 'T', cell: () => 't' }, { key: 'b', header: 'B', phone: 'block', cell: () => 'under' }]} />)
  expect(screen.getAllByText('under').find((e) => e.tagName === 'DD')!.className).not.toContain('text-right')
})

it('names a link by its title, else by its site', () => {
  expect(linkName('https://www.example.test/a/b?c=1')).toBe('example.test')
  expect(linkName('https://example.test/a', 'Welcome pack')).toBe('Welcome pack')
  expect(linkName('https://example.test/a', 'https://example.test/a')).toBe('example.test')
})
