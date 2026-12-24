// @vitest-environment happy-dom
/** Second design fix round: the shared parts. */
import fs from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { Button, Disclosure, Input, LinkifiedText, Markdown, Modal, SheetForm } from '.'
import { resetModalStackForTests } from './Modal/modalStack'
import { AVATAR_BG_COLORS } from '../../types'
import { isOwnAddress } from '../../lib/readableTitle'
import { parseCss, ratio, resolveColor, themeVars } from '../../../scripts/lib/contrast.mjs'

afterEach(() => {
  cleanup()
  resetModalStackForTests()
})

describe('links', () => {
  it('a bare address is called by its site; a written title stays', () => {
    render(<Markdown>{'See https://www.example.test/villa-welcome-pack and [Welcome pack](https://example.test/b) and www.other.test/x'}</Markdown>)
    const [bare, titled, www] = screen.getAllByRole('link')
    expect(bare.textContent).toBe('example.test')
    expect(bare.getAttribute('href')).toBe('https://www.example.test/villa-welcome-pack')
    expect(titled.textContent).toBe('Welcome pack')
    expect(www.textContent).toBe('other.test')
  })

  it('knows its own address however it is written', () => {
    expect(isOwnAddress('https://example.test/a b', 'https://example.test/a%20b')).toBe(true)
    expect(isOwnAddress('www.example.test/', 'http://www.example.test')).toBe(true)
    expect(isOwnAddress('Welcome pack', 'https://example.test')).toBe(false)
    expect(isOwnAddress('someone@example.test', 'mailto:someone@example.test')).toBe(false)
  })

  it('plain text: outside links by site, links into the app by their labels', () => {
    render(
      <MemoryRouter>
        <LinkifiedText text="https://hub.example.test/long/path?x=1 and https://trips.fontem.ai/abc?tab=money" />
      </MemoryRouter>
    )
    expect(screen.getByRole('link').textContent).toBe('hub.example.test')
    expect(screen.getByRole('button').textContent).toBe('Money')
  })
})

describe('a marked field', () => {
  it('names the missing line while marked, beside what it already named', () => {
    const form = (missing: { text: string; field: string } | null) => (
      <>
        <Input id="amount" label="Amount" helperText="In pounds" />
        <Button missing={missing}>Save</Button>
      </>
    )
    const { rerender } = render(form({ text: 'Add an amount.', field: 'amount' }))
    const field = screen.getByLabelText('Amount')
    expect(field.getAttribute('aria-describedby')).toBe('amount-helper')
    fireEvent.click(screen.getByRole('button'))
    const ids = field.getAttribute('aria-describedby')!.split(' ')
    expect(ids[0]).toBe('amount-helper')
    expect(document.getElementById(ids[1])!.textContent).toBe('Add an amount.')
    rerender(form(null))
    expect(field.getAttribute('aria-describedby')).toBe('amount-helper')
  })
})

describe('a number box holding something that is not a number', () => {
  const type = (box: HTMLElement, value: string, bad: boolean) => {
    Object.defineProperty(box, 'validity', { configurable: true, value: { badInput: bad } })
    fireEvent.input(box, { target: { value } })
  }

  it.each([['a form that never says what is missing', false], ['a form that does', true]])('counts as missing, not as empty: %s', (_name, says) => {
    const save = vi.fn()
    render(
      <SheetForm submitLabel="Save" onSubmit={save} {...(says ? { missing: null } : {})}>
        <Input label="Nights" type="number" />
      </SheetForm>
    )
    const box = screen.getByLabelText('Nights')
    type(box, '', true)
    const button = screen.getByRole('button', { name: 'Save' })
    expect(button.hasAttribute('data-incomplete')).toBe(true)
    fireEvent.click(button)
    fireEvent.submit(box.closest('form')!)
    expect(save).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toBe('Enter a number.')
    expect(document.activeElement).toBe(box)
    type(box, '3', false)
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(save).toHaveBeenCalledTimes(1)
  })
})

it('only the top sheet is seen; the first keeps the dimming; the one below keeps what was typed', () => {
  const sheets = (top: boolean) => (
    <>
      <Modal isOpen onClose={() => {}} title="Lower">
        <input aria-label="Note" />
      </Modal>
      <Modal isOpen={top} onClose={() => {}} title="Upper">x</Modal>
    </>
  )
  const { rerender } = render(sheets(false))
  fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'kept' } })
  rerender(sheets(true))
  const [lower, upper] = Array.from(document.querySelectorAll('[data-modal-root]'))
  expect(lower.hasAttribute('data-sheet-below')).toBe(true)
  expect(lower.hasAttribute('data-sheet-over')).toBe(false)
  expect(upper.hasAttribute('data-sheet-over')).toBe(true)
  expect(upper.hasAttribute('data-sheet-below')).toBe(false)
  expect(lower.querySelector('[data-sheet-panel]')).not.toBeNull()
  rerender(sheets(false))
  expect(lower.hasAttribute('data-sheet-below')).toBe(false)
  expect((screen.getByLabelText('Note') as HTMLInputElement).value).toBe('kept')
})

it('a Disclosure draws the inset line of a row', () => {
  const { container } = render(<Disclosure title="More">x</Disclosure>)
  expect(container.firstElementChild!.className).toContain('row-line')
})

it("the letter keeps 4.5:1 on every offered disc colour, light and dark", () => {
  const rules = parseCss(fs.readFileSync('src/index.css', 'utf8'))
  for (const theme of ['light', 'dark'] as const) {
    const vars = themeVars(rules, theme)
    const ink = resolveColor('var(--text-primary)', vars)
    const share = parseFloat(vars['--disc-mix']) / 100
    expect(share).toBe(theme === 'dark' ? 0.4 : 0.24)
    for (const colour of [...AVATAR_BG_COLORS.map((c) => c.value), '#1f9d90', '#9ca3af']) {
      const own = resolveColor(colour, vars)
      for (const surface of ['--surface-raised', '--surface-sheet']) {
        const under = resolveColor(`var(${surface})`, vars)
        const disc = own.map((v: number, i: number) => v * share + under[i] * (1 - share))
        expect(ratio(ink, disc), `${colour} ${theme} ${surface}`).toBeGreaterThanOrEqual(4.5)
      }
    }
  }
})
