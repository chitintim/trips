// @vitest-environment happy-dom
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ActionCardView } from './ActionCardView'

const view = { icon: 'edit' as const, title: 'Change a to-do', rows: [], line: 'Rename it', confirmLabel: 'Save change', notes: [] }

describe('a card on an archived trip', () => {
  it('gives the reason and offers no button', () => {
    render(<ActionCardView view={view} tier="review" phase="stale" message="whatever" invalid={false} doneText={null} showUndo={false} undoing={false} undone={false} onConfirm={vi.fn()} onDismiss={vi.fn()} onUndo={vi.fn()} readOnlyReason="This trip is archived, so it can’t be changed." />)
    expect(screen.getByRole('status').textContent).toContain('This trip is archived')
    expect(screen.queryByRole('button')).toBeNull()
  })
})
