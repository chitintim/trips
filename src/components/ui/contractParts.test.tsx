// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { ActionRow, Button, DataList, Modal, SheetFooter } from '.'

describe('SheetFooter', () => {
  it('draws in the pinned footer of the sheet around it, and in place outside one', () => {
    render(<Modal isOpen onClose={() => {}} title="Sheet"><SheetFooter><button>Save</button></SheetFooter></Modal>)
    expect(screen.getByText('Save').closest('[data-sheet-footer]')).not.toBeNull()
    render(<SheetFooter><button>Alone</button></SheetFooter>)
    expect(screen.getByText('Alone').closest('[data-sheet-footer]')).toBeNull()
  })
  it('submits a form it is outside of', () => {
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault())
    render(<Modal isOpen onClose={() => {}} title="Sheet"><form id="f" onSubmit={onSubmit} /><SheetFooter><Button type="submit" form="f">Go</Button></SheetFooter></Modal>)
    fireEvent.click(screen.getByRole('button', { name: 'Go' }))
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })
})

describe('ActionRow and DataList', () => {
  it('keeps the destructive action apart', () => {
    render(<ActionRow danger={<Button variant="danger-quiet">Delete</Button>}><Button variant="secondary">Edit</Button></ActionRow>)
    expect(screen.getByRole('button', { name: 'Edit' }).parentElement).not.toBe(screen.getByRole('button', { name: 'Delete' }).parentElement)
  })
  it('gives a table and a list with the same facts', () => {
    render(<DataList label="Users" rowKey={(r) => r.id} rows={[{ id: '1', name: 'Olivia', trips: 4 }]} columns={[{ key: 'n', header: 'User', cell: (r) => r.name, phone: 'title' }, { key: 't', header: 'Trips', cell: (r) => r.trips, numeric: true }]} />)
    for (const role of ['table', 'list'] as const) expect(within(screen.getByRole(role, { name: 'Users' })).getByText('4')).toBeTruthy()
  })
})
