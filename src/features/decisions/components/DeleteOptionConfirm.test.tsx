// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { DeleteOptionConfirm } from './DeleteOptionConfirm'

describe('DeleteOptionConfirm', () => {
  it('says what the delete takes with it and needs a second, explicit tap', () => {
    const onConfirm = vi.fn()
    const onCancel = vi.fn()
    render(<DeleteOptionConfirm pickedBy={3} onConfirm={onConfirm} onCancel={onCancel} />)
    expect(screen.getByText('Delete this option?')).toBeTruthy()
    expect(screen.getByText(/3 people have picked it/)).toBeTruthy()
    expect(onConfirm).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Delete option' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('"Keep it" backs out without deleting', () => {
    const onConfirm = vi.fn()
    const onCancel = vi.fn()
    render(<DeleteOptionConfirm pickedBy={0} onConfirm={onConfirm} onCancel={onCancel} />)
    expect(screen.getByText(/Nobody has picked it yet/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Keep it' }))
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onConfirm).not.toHaveBeenCalled()
  })
})
