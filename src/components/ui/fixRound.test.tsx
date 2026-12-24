// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { UserAvatar } from './Avatar'
import { Button } from './Button'
import { DataList } from './DataList'
import { formatDeadlineLabel } from './Deadline'
import { Input } from './Input'
import { Row } from './Row'
import { SheetForm } from './SheetForm'
import { Stepper } from './Stepper'
import { Tabs } from './Tabs'

afterEach(cleanup)

describe('Button missing', () => {
  it('not passed: a bare button', () => {
    const { container } = render(<Button>Save</Button>)
    expect(container.firstElementChild?.tagName).toBe('BUTTON')
  })

  it('something missing, then nothing: the line says it, turns into an alert on a tap, and the button keeps its place and focus', () => {
    const onClick = vi.fn()
    const form = (missing: { text: string; field: string } | null) => (
      <>
        <input id="amount" />
        <Button missing={missing} onClick={onClick}>Save</Button>
      </>
    )
    const { rerender, container } = render(form({ text: 'Add an amount.', field: 'amount' }))
    const button = screen.getByRole('button', { name: 'Save' })
    const note = () => document.getElementById(button.getAttribute('aria-describedby')!)!
    expect(note().textContent).toBe('Add an amount.')
    expect(note().className).toContain('--text-secondary')
    expect(note().className).toContain('min-h-5')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(button.className).not.toContain('disabled:opacity')

    fireEvent.click(button)
    expect(onClick).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toBe('Add an amount.')
    expect(note().className).toContain('--text-danger')
    expect(document.activeElement).toBe(container.querySelector('#amount'))

    button.focus()
    rerender(form(null))
    expect(screen.getByRole('button', { name: 'Save' })).toBe(button)
    expect(document.activeElement).toBe(button)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(container.querySelector('.min-h-5')?.textContent).toBe('')
    fireEvent.click(button)
    expect(onClick).toHaveBeenCalledTimes(1)
  })
})

describe('SheetForm', () => {
  const form = (complete: boolean, onSubmit: () => void) => (
    <SheetForm onSubmit={onSubmit} submitLabel="Delete for ever" submitVariant="danger" missing={complete ? undefined : { text: 'Type the name.', field: 'name' }}>
      <Input id="name" label="Name" type="url" />
    </SheetForm>
  )

  it('a danger button is outlined while something is missing and filled once complete; Enter writes nothing until then', () => {
    const onSubmit = vi.fn()
    const { rerender, container } = render(form(false, onSubmit))
    const button = screen.getByRole('button', { name: 'Delete for ever' })
    expect(button.className).toContain('border-[var(--text-danger)]')
    expect(button.className).not.toContain('bg-[var(--danger)]')
    expect(container.querySelector('form')!.noValidate).toBe(true)
    fireEvent.submit(container.querySelector('form')!)
    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toBe('Type the name.')
    // `undefined` from a caller that passes the prop keeps the same button and the line's space.
    rerender(form(true, onSubmit))
    expect(screen.getByRole('button', { name: 'Delete for ever' })).toBe(button)
    expect(button.className).toContain('bg-[var(--danger)]')
    expect(container.querySelector('.min-h-5')).not.toBeNull()
  })

  it('a caller that never passes missing gets a bare button', () => {
    const { container } = render(
      <SheetForm onSubmit={() => {}} submitLabel="Save">
        <Input label="Name" />
      </SheetForm>
    )
    expect(container.querySelector('.min-h-5')).toBeNull()
  })
})

describe('empty date and time boxes', () => {
  const hint = () => document.querySelector('[data-date-hint]')

  it.each([['date', 'Add a date'], ['datetime-local', 'Add a date'], ['month', 'Add a date'], ['time', 'Add a time']])('%s says "%s", hidden on focus, gone with a value', (type, words) => {
    render(<Input aria-label="When" type={type} />)
    const box = screen.getByLabelText('When') as HTMLInputElement
    expect(hint()?.textContent).toBe(words)
    expect(hint()?.getAttribute('aria-hidden')).toBe('true')
    expect(box.hasAttribute('data-empty')).toBe(true)
    expect(box.className.split(' ')).toContain('flex')
    expect(box.className.split(' ')).not.toContain('block')
    // Hidden on focus by the stylesheet (a browser may not send a focus event for a date box).
    expect(box.parentElement!.className.split(' ')).toContain('group')
    expect(hint()?.className.split(' ')).toContain('group-focus-within:hidden')
  })

  it('has no hint with a value', () => {
    const { rerender } = render(<Input aria-label="When" type="date" value="2027-01-24" onChange={() => {}} />)
    expect(hint()).toBeNull()
    expect(screen.getByLabelText('When').hasAttribute('data-empty')).toBe(false)
    rerender(<Input aria-label="When" type="date" value="" onChange={() => {}} />)
    expect(hint()).not.toBeNull()
  })

  it('a text box has none', () => {
    render(<Input aria-label="Name" />)
    expect(hint()).toBeNull()
    expect(screen.getByLabelText('Name').className.split(' ')).toContain('block')
  })
})

describe('UserAvatar without a picture', () => {
  const face = (ui: React.ReactElement) => render(ui).container.firstElementChild as HTMLElement

  it.each([
    ['the row\'s full name', { full_name: 'Jun Tanaka', avatar_url: null }, undefined, 'J'],
    ['the first name', { full_name: null, first_name: 'mika', avatar_data: null }, undefined, 'M'],
    ['a real alt', { email: 'sam@example.test', avatar_url: null }, 'sam@example.test', 'S'],
    ['the row before the alt', { name: 'Jun' }, 'Zed', 'J'],
  ])('takes the initial from %s', (_what, row, alt, letter) => {
    expect(face(<UserAvatar avatarData={row} alt={alt} />).textContent).toBe(letter)
  })

  it('with no name at all draws a person, never "A" or "?"', () => {
    for (const ui of [<UserAvatar avatarData={null} />, <UserAvatar avatarData={{ email: 'sam@example.test' }} />, <UserAvatar alt="" />]) {
      const el = face(ui)
      expect(el.textContent).toBe('')
      expect(el.querySelector('svg')).not.toBeNull()
      cleanup()
    }
  })

  it('keeps alt as the accessible name', () => {
    render(<UserAvatar avatarData={{ full_name: 'Jun Tanaka' }} alt="Jun" />)
    expect(screen.getByRole('img', { name: 'Jun' }).textContent).toBe('J')
  })
})

describe('words and lines', () => {
  it('deadlines write units in full, held to their number', () => {
    const now = Date.parse('2027-01-10T12:00:00Z')
    const at = (ms: number, kind: 'deadline' | 'offer' = 'deadline') => formatDeadlineLabel(new Date(now + ms).toISOString(), kind, now)
    const h = 3_600_000
    // a day gone by is named on the reader's own calendar: at UTC+14 noon on the 8th is already the 9th
    const readers = (ms: number) => { const d = new Date(now + ms); return `Was due ${d.getDate()} Jan` }
    expect([at(120 * h), at(30 * h), at(6 * h), at(h), at(20 * 60_000), at(-48 * h), at(-25 * h, 'offer'), at(-h)]).toEqual([
      '5\u00a0days left', '1\u00a0day left', '6\u00a0hours left', '1\u00a0hour left', '20\u00a0minutes left',
      readers(-48 * h), 'Offer expired · 1\u00a0day ago', readers(-h),
    ])
  })

  it('rows and the phone list draw the inset line, not a border', () => {
    render(
      <>
        <Row title="A" meta="b" data-testid="row" />
        <DataList label="Trips" rows={[{ id: '1' }]} rowKey={(r) => r.id} columns={[{ key: 'id', header: 'Id', cell: (r) => r.id }]} />
      </>
    )
    for (const el of [screen.getByTestId('row'), screen.getByRole('listitem')]) {
      expect(el.className).toContain('row-line')
      expect(el.className).not.toContain('border-t')
    }
  })

  it('the stepper names the current step under the dots', () => {
    render(<Stepper current="a" steps={[{ key: 'a', label: 'Invitation' }, { key: 'b', label: 'Code' }, { key: 'c', label: 'You' }]} />)
    // The dot is drawn by MetaText, so the line is read as a whole.
    expect(screen.getByText('Invitation', { selector: '[data-meta-parts] span' }).closest('p')!.textContent!.replace(/\s+/g, ' ')).toBe('Step 1 of 3 · Invitation')
    expect(document.querySelectorAll('[data-step-line]')).toHaveLength(2)
  })

  it.each([[300, ''], [600, 'black calc(100% - 24px), transparent']])('a tab strip %ipx wide in a 300px box fades only the side with more', (wide, fade) => {
    // happy-dom has no layout: give every box its sizes.
    Object.defineProperty(HTMLDivElement.prototype, 'scrollWidth', { configurable: true, get: () => wide })
    Object.defineProperty(HTMLDivElement.prototype, 'clientWidth', { configurable: true, get: () => 300 })
    render(
      <Tabs value="one" onChange={() => {}}>
        <Tabs.List>
          <Tabs.Tab value="one">One</Tabs.Tab>
        </Tabs.List>
      </Tabs>
    )
    const mask = screen.getByRole('tablist').style.maskImage
    if (fade) expect(mask).toContain(fade)
    else expect(mask).toBeFalsy()
    Reflect.deleteProperty(HTMLDivElement.prototype, 'scrollWidth')
    Reflect.deleteProperty(HTMLDivElement.prototype, 'clientWidth')
  })
})
