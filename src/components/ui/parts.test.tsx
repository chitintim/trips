// @vitest-environment happy-dom
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { TRIP_HUES, tripHue } from '../../lib/tripColour'
import {
  AvatarStack, Badge, Banner, Button, Chip, DateTile, Deadline, Disclosure, Icon, IconButton, Input, Money, OptionCard, Row, Section,
  SegmentedControl, Select, Skeleton, Tabs, TextArea, TickCircle, UserAvatar,
} from './index'

/** 44px or more: Tailwind's h-11 / min-h-11 and up. */
const TALL = /(?<![\w-])(?:min-)?h-(?:11|12|14)(?![\w-])/
  // `chip` is 44px high in src/index.css.
  const tall = new RegExp(`${TALL.source}|(?<![\\w-])chip(?![\\w-])`)

describe('every control is at least 44px high', () => {
  it('buttons, chips, segments, tabs, fields and icon buttons', () => {
    render(
      <MemoryRouter>
        <Button size="sm">small</Button>
        <Button>medium</Button>
        <Button size="lg" variant="quiet">large</Button>
        <Chip onClick={() => {}}>chip</Chip>
        <Chip onDismiss={() => {}}>removable</Chip>
        <SegmentedControl size="sm" options={[{ value: 'a', label: 'segment' }]} value="a" onChange={() => {}} />
        <Tabs value="t" onChange={() => {}}>
          <Tabs.List>
            <Tabs.Tab value="t">tab</Tabs.Tab>
          </Tabs.List>
        </Tabs>
        <IconButton icon="more" label="icon button" />
        <TickCircle checked={false} onChange={() => {}} label="tick" />
        <Disclosure title="disclosure">x</Disclosure>
        <OptionCard kind="one" title="option" onClick={() => {}} />
        <Row title="row" onClick={() => {}} />
      </MemoryRouter>
    )
    const controls = [...document.querySelectorAll('button')]
    expect(controls.length).toBeGreaterThanOrEqual(13)
    for (const el of controls) expect(el.className, el.textContent || el.getAttribute('aria-label') || '').toMatch(tall)
  })

  it('fields of every size are 48px with 16px text and a control outline', () => {
    render(
      <>
        <Input label="small" size="sm" />
        <Input label="large" size="lg" />
        <Select label="pick" size="sm" options={[{ value: 'a', label: 'A' }]} />
        <TextArea label="long" />
      </>
    )
    for (const name of ['small', 'large', 'pick', 'long']) {
      const el = screen.getByLabelText(name)
      if (el.tagName !== 'TEXTAREA') expect(el.className).toContain('h-12')
      expect(el.className).toContain('text-body')
      expect(el.className).toContain('rounded-control')
      expect(el.className).toContain('border-[var(--border-control)]')
      expect(el.className).toContain('focus:outline-[var(--action)]')
    }
  })
})

describe('fields', () => {
  it('says the error under the field, for a screen reader too', () => {
    render(<Input label="Name" error="Add a name." />)
    expect(screen.getByRole('alert').textContent).toBe('Add a name.')
    expect(screen.getByLabelText('Name').getAttribute('aria-invalid')).toBe('true')
  })

  it('draws an empty date muted and a filled one in the text colour, controlled or not', () => {
    const { rerender } = render(<Input label="When" type="date" value="" onChange={() => {}} />)
    expect(screen.getByLabelText('When').className).toContain('text-[var(--text-muted)]!')
    rerender(<Input label="When" type="date" value="2027-01-24" onChange={() => {}} />)
    expect(screen.getByLabelText('When').className).not.toContain('text-[var(--text-muted)]!')
    render(<Input label="Loose" type="time" />)
    const loose = screen.getByLabelText('Loose')
    expect(loose.className).toContain('text-[var(--text-muted)]!')
    fireEvent.change(loose, { target: { value: '09:30' } })
    expect(loose.className).not.toContain('text-[var(--text-muted)]!')
  })
})

describe('parts', () => {
  it('Button with something missing says it on tap and stops once it is there', () => {
    const onClick = vi.fn()
    const { rerender } = render(<Button missing={{ text: 'Add an amount.' }} onClick={onClick}>Save</Button>)
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByRole('alert').textContent).toBe('Add an amount.')
    expect(onClick).not.toHaveBeenCalled()
    rerender(<Button missing={null} onClick={onClick}>Save</Button>)
    expect(screen.queryByRole('alert')).toBeNull()
    rerender(<Button missing={{ text: 'Add a title.' }} onClick={onClick}>Save</Button>)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('Icon is hidden unless it has a label', () => {
    const { container } = render(
      <>
        <Icon name="close" />
        <Icon name="warning" label="Late" />
      </>
    )
    expect(container.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true')
    expect(screen.getByRole('img', { name: 'Late' })).toBeTruthy()
  })

  it('Row keeps its tick and action outside its own button', () => {
    const onClick = vi.fn()
    render(<Row title="Buy insurance" meta="by Friday" metaTone="warn" onClick={onClick} control={<TickCircle checked={false} onChange={() => {}} label="tick" />} action={<IconButton icon="more" label="More" />} />)
    const main = screen.getByRole('button', { name: /Buy insurance/ })
    expect(main.querySelector('button')).toBeNull()
    fireEvent.click(main)
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(screen.getByText('by Friday').className).toContain('--text-warn')
  })

  it('TickCircle is a checkbox', () => {
    const onChange = vi.fn()
    render(<TickCircle checked={false} onChange={onChange} label="Mark done" />)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Mark done' }))
    expect(onChange).toHaveBeenCalledWith(true)
  })

  it('Section names itself by its heading and hides a zero count', () => {
    render(
      <>
        <Section title="Your to-dos" count={3}>x</Section>
        <Section title="Organising" count={0}>x</Section>
      </>
    )
    expect(screen.getByRole('region', { name: 'Your to-dos 3' })).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Organising' })).toBeTruthy()
  })

  it('two trips with different hues have different tile colours', () => {
    const ids = Array.from({ length: 60 }, (_, i) => `trip-${i}`)
    const other = ids.find((id) => tripHue(id) !== tripHue(ids[0]))!
    const { container } = render(
      <>
        <DateTile seed={ids[0]} date="2027-01-24" />
        <DateTile seed={other} date="2027-01-24" />
      </>
    )
    const [a, b] = [...container.querySelectorAll<HTMLElement>('[data-trip-hue]')]
    expect(a.style.getPropertyValue('--trip-tile')).toBe(`var(--trip-${tripHue(ids[0])})`)
    expect(a.style.getPropertyValue('--trip-tile')).not.toBe(b.style.getPropertyValue('--trip-tile'))
    expect(TRIP_HUES).toContain(tripHue(other))
    expect(a.textContent).toBe('24Jan')
  })

  it('Money prints the original first and marks estimates', () => {
    const { container } = render(
      <>
        <Money minor={9200} currency="GBP" original={{ minor: 18400, currency: 'JPY' }} />
        <Money minor={9200} currency="GBP" approx tone="incoming" />
      </>
    )
    const [a, b] = [...container.querySelectorAll('span')]
    expect(a.textContent).toMatch(/^.*18,400 ≈ £92\.00$/)
    expect(b.textContent).toBe('≈£92.00')
    expect(b.className).toContain('--text-success')
  })

  it('Banner, AvatarStack, Disclosure and OptionCard', () => {
    const dismiss = vi.fn()
    render(
      <>
        <Banner tone="danger" title="Not saved" role="alert" onDismiss={dismiss}>Try again.</Banner>
        <AvatarStack people={Array.from({ length: 6 }, (_, i) => ({ id: `${i}`, name: `P${i}` }))} />
        <Disclosure title="More options">inside</Disclosure>
        <OptionCard kind="rank" title="Onsen" selected rank={2} onClick={() => {}} />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(dismiss).toHaveBeenCalled()
    expect(screen.getByText('+2')).toBeTruthy()
    expect(screen.queryByText('inside')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'More options' }))
    expect(screen.getByText('inside')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Onsen/ }).getAttribute('aria-pressed')).toBe('true')
  })

  it('Badge has no border or dot, and only three colours besides neutral', () => {
    render(
      <>
        <Badge variant="info" dot size="lg">Plain</Badge>
        <Badge variant="error">Overdue</Badge>
      </>
    )
    const plain = screen.getByText('Plain')
    expect(plain.children).toHaveLength(0)
    expect(plain.className).not.toContain('border')
    expect(plain.className).toContain('--surface-sunken')
    expect(screen.getByText('Overdue').className).toContain('--text-danger')
  })

  it('a chosen chip is never white on teal; a segment count is a plain number', () => {
    render(
      <>
        <Chip selected onClick={() => {}}>All</Chip>
        <SegmentedControl options={[{ value: 'a', label: 'Questions', badge: 3 }]} value="a" onChange={() => {}} />
      </>
    )
    const chip = screen.getByRole('button', { name: 'All' })
    // The chosen look is the `chip` utility's, in src/index.css.
    expect(chip.className).toMatch(/(?<![\w-])chip(?![\w-])/)
    expect(chip.hasAttribute('data-selected')).toBe(true)
    expect(chip.className).not.toContain('text-white')
    expect(screen.getByLabelText('3 open').className).not.toContain('bg-')
  })

  it('Deadline is plain words with a tone', () => {
    const soon = new Date(Date.now() + 30 * 3600_000).toISOString()
    render(<Deadline date={soon} />)
    const el = screen.getByText('1 day left')
    expect(el.className).toContain('--text-warn')
    expect(el.className).not.toContain('border')
  })

  it('an avatar is a softened disc of the person\'s colour', () => {
    render(<UserAvatar alt="olivia" avatarData={{ emoji: '🦊', bgColor: '#ff0000' }} />)
    const disc = screen.getByRole('img', { name: 'olivia' })
    expect(disc.style.getPropertyValue('--disc')).toBe('#ff0000')
    expect(disc.className).toContain('var(--disc)_var(--disc-mix)')
    expect(disc.className).not.toContain('text-white')
  })

  it('the list skeleton draws 56px rows', () => {
    render(<Skeleton variant="list" lines={3} />)
    const rows = screen.getByRole('status').querySelectorAll('[data-row]')
    expect(rows).toHaveLength(3)
    expect(rows[0].className).toContain('min-h-14')
  })
})
