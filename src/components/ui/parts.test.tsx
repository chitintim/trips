// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { Button, ButtonStack, CardFoot, CheckGroup, CheckRow, Chip, Disclosure, Input, Note, Select, SheetForm, Skeleton } from '.'

describe('CheckRow and CheckGroup', () => {
  it('a row is one label of 44px with a 24px box, a title and a second line', () => {
    const onChange = vi.fn()
    render(<CheckRow type="checkbox" checked={false} onChange={onChange} title="Vegetarian" hint="No meat or fish" name="diet" value="veg" id="veg" />)
    const box = screen.getByRole('checkbox') as HTMLInputElement
    expect([box.id, box.name, box.value]).toEqual(['veg', 'diet', 'veg'])
    expect(box.className).toContain('h-6')
    expect(box.closest('label')!.className).toContain('min-h-11')
    fireEvent.click(screen.getByText('No meat or fish'))
    expect(onChange).toHaveBeenCalledWith(true)
  })

  it('a disabled row is greyed by its ink, not faded', () => {
    render(<CheckRow type="radio" checked disabled onChange={() => {}} title="Yes" />)
    const label = screen.getByRole('radio').closest('label')!
    expect(label.innerHTML).toContain('--text-secondary')
    expect(label.outerHTML).not.toMatch(/opacity-/)
  })

  it('a group is a fieldset with its legend, 8px between rows, and takes a tap from a main button', () => {
    render(
      <>
        <CheckGroup legend="Who paid?" id="payer">
          <CheckRow type="radio" name="p" checked={false} onChange={() => {}} title="Olivia" />
          <CheckRow type="radio" name="p" checked={false} onChange={() => {}} title="Priya" />
        </CheckGroup>
        <Button missing={{ text: 'Say who paid.', field: 'payer' }}>Add</Button>
      </>,
    )
    const group = screen.getByRole('group', { name: 'Who paid?' })
    expect(group.id).toBe('payer')
    expect(group.className).toContain('gap-2')
    fireEvent.click(screen.getByRole('button'))
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Olivia' }))
    expect(group.getAttribute('data-missing')).toBe('')
  })
})

describe('the gaps belong to the parts (142, 3)', () => {
  it('CardFoot and ButtonStack', () => {
    render(
      <>
        <CardFoot className="x">
          <button>a</button>
        </CardFoot>
        <ButtonStack>
          <button>b</button>
        </ButtonStack>
      </>,
    )
    const foot = screen.getByRole('button', { name: 'a' }).parentElement!
    expect(foot.className).toBe('inset-line flex flex-wrap items-center justify-between gap-2 px-2 py-2 x')
    expect(screen.getByRole('button', { name: 'b' }).parentElement!.className).toContain('flex flex-col gap-3')
  })

  it('stacked sheet buttons are 12px apart', () => {
    render(
      <SheetForm submitLabel="Save" onSubmit={() => {}} extraActions={<button type="button">More</button>}>
        x
      </SheetForm>,
    )
    expect(screen.getByRole('button', { name: 'Save' }).parentElement!.className).toContain('gap-3')
  })

  it('a field offers what would fill it, under the box', () => {
    const onClick = vi.fn()
    render(
      <>
        <Input label="Name" suggestion={{ label: 'Use Japow 2027', onClick }} />
        <Select label="Zone" options={[]} suggestion={{ label: 'Use Tokyo', onClick }} />
      </>,
    )
    for (const name of ['Use Japow 2027', 'Use Tokyo']) {
      const button = screen.getByRole('button', { name })
      expect(button.className).toContain('mt-2')
      fireEvent.click(button)
    }
    expect(onClick).toHaveBeenCalledTimes(2)
  })

  it('an opened Disclosure leaves room above what it holds', () => {
    render(
      <Disclosure title="Place" defaultOpen>
        <button>in</button>
      </Disclosure>,
    )
    expect(screen.getByRole('button', { name: 'in' }).parentElement!.className).toContain('pt-2')
  })
})

describe('Note (142, 3.4)', () => {
  it('is 16px from 120 characters and 14px under that', () => {
    render(
      <>
        <Note id="short">{'a'.repeat(119)}</Note>
        <Note id="long" tone="warn">
          {'b'.repeat(120)}
        </Note>
      </>,
    )
    expect(document.getElementById('short')!.className).toBe('text-meta text-[var(--text-secondary)]')
    expect(document.getElementById('long')!.className).toBe('text-body text-[var(--text-warn)]')
  })
})

describe('chosen or not (142, 6.5)', () => {
  it('a chip in a group where several can be chosen has a tick when chosen', () => {
    const { rerender } = render(<Chip mark selected>Ski</Chip>)
    expect(screen.getByRole('button', { name: 'Ski' }).querySelector('svg')).not.toBeNull()
    rerender(<Chip mark>Ski</Chip>)
    expect(screen.getByRole('button').querySelector('svg')).toBeNull()
    rerender(<Chip selected>Ski</Chip>)
    expect(screen.getByRole('button').querySelector('svg')).toBeNull()
  })
})

describe('loading words (142, 6.1 row 8)', () => {
  it('shows its label after 400ms, in place of the hidden word', () => {
    vi.useFakeTimers()
    for (const variant of ['text', 'card', 'list', 'avatar'] as const) {
      const { unmount } = render(<Skeleton variant={variant} label="Loading…" />)
      expect(screen.queryByText('Loading…')).toBeNull()
      expect(screen.getByText('Loading')).toBeTruthy()
      act(() => void vi.advanceTimersByTime(400))
      expect(screen.getByText('Loading…').className).toContain('text-meta')
      expect(screen.getByText('Loading…').className).not.toContain('sr-only')
      expect(screen.queryByText('Loading')).toBeNull()
      unmount()
    }
    vi.useRealTimers()
  })
})
