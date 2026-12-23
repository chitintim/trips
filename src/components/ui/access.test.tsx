// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { Avatar, Button, Input, TextArea, UserAvatar } from '.'

afterEach(cleanup)

describe('an avatar beside its name says nothing', () => {
  it.each([
    ['initials', null],
    ['emoji', { emoji: 'x', bgColor: '#000000' }],
    ['icon', { type: 'icon', icon: 'mountain', bgColor: '#000000' }],
  ])('%s', (_kind, data) => {
    const { container } = render(
      <>
        <UserAvatar avatarData={data} alt="" />
        <Avatar avatarData={data} alt="" />
      </>,
    )
    expect(screen.queryByRole('img')).toBeNull()
    for (const el of Array.from(container.children)) expect(el.getAttribute('aria-hidden')).toBe('true')
  })

  it('and still says the name where it is the only thing', () => {
    render(<UserAvatar avatarData={null} alt="Pat" />)
    expect(screen.getByRole('img', { name: 'Pat' })).toBeTruthy()
  })
})

describe('a field with an error showing is marked invalid', () => {
  it('whatever the caller passes', () => {
    render(
      <>
        <Input label="One" error="No." aria-invalid={undefined} />
        <TextArea label="Two" error="No." aria-invalid={false} />
      </>,
    )
    for (const name of ['One', 'Two']) expect(screen.getByLabelText(name).getAttribute('aria-invalid')).toBe('true')
  })

  it('while a button’s "what is missing" line points at it, and no longer once filled in', () => {
    const view = (missing: { text: string; field: string } | null) => (
      <>
        <Input id="amount" label="Amount" />
        <Button missing={missing}>Save</Button>
      </>
    )
    const { rerender } = render(view({ text: 'Add an amount.', field: 'amount' }))
    const field = screen.getByLabelText('Amount')
    expect(field.getAttribute('aria-invalid')).toBe('false')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(field.getAttribute('aria-invalid')).toBe('true')
    rerender(view(null))
    expect(field.getAttribute('aria-invalid')).toBe('false')
  })
})
