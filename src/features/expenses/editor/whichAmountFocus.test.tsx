// @vitest-environment happy-dom
/** The two readings of an amount go away when one is tapped: the focus goes to the box they were about, and the question is said when it appears. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MoneyQuestion } from '../components/MoneyQuestion'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

/** Two boxes with a question under each, as the editors lay them out. */
function Boxes({ start, boxId }: { start: [string, string]; boxId?: boolean }) {
  const [a, setA] = useState(start[0])
  const [b, setB] = useState(start[1])
  return (
    <div role="dialog" aria-label="Sheet">
      <input id="first" aria-label="First" value={a} onChange={(e) => setA(e.target.value)} />
      <input id="second" aria-label="Second" value={b} onChange={(e) => setB(e.target.value)} />
      <MoneyQuestion text={a} currency="GBP" heading="Which first?" onPick={setA} boxId={boxId ? 'first' : undefined} />
      <MoneyQuestion text={b} currency="GBP" heading="Which second?" onPick={setB} />
    </div>
  )
}

const pick = (name: string) => fireEvent.click(screen.getByRole('group', { name }).querySelector('button')!)
const box = (name: string) => screen.getByRole('textbox', { name })

describe('a tapped reading', () => {
  it('sends the focus to the box that holds that text, past one that does not', () => {
    render(<Boxes start={['1,000', '5']} />)
    pick('Which first?')
    expect(document.activeElement).toBe(box('First'))
    expect(screen.queryByRole('group')).toBeNull()
  })

  it('and to the box it names, where two hold the same text', () => {
    render(<Boxes start={['1,000', '1,000']} boxId />)
    pick('Which first?')
    expect(document.activeElement).toBe(box('First'))
    pick('Which second?')
    expect(document.activeElement).toBe(box('Second'))
  })
})

it('the question is said, in the sheet, when it appears', () => {
  vi.useFakeTimers()
  render(<Boxes start={['', '']} />)
  fireEvent.change(box('Second'), { target: { value: '1,000' } })
  vi.advanceTimersByTime(200)
  const region = screen.getByRole('dialog').querySelector('[data-announcer]')!
  expect(region.getAttribute('aria-live')).toBe('polite')
  expect(region.textContent).toContain('Which second?')
})

it('the spoken question is gone once a reading is picked, or the question goes some other way (review 191 note 6)', () => {
  vi.useFakeTimers()
  const view = render(<Boxes start={['1,000', '']} />)
  const said = () => screen.getByRole('dialog').querySelector('[data-announcer]')!.textContent
  vi.advanceTimersByTime(200)
  expect(said()).toContain('Which first?')
  pick('Which first?')
  expect(said()).toBe('')
  // typed over: the question closes
  fireEvent.change(box('Second'), { target: { value: '1,000' } })
  vi.advanceTimersByTime(200)
  expect(said()).toContain('Which second?')
  fireEvent.change(box('Second'), { target: { value: '7' } })
  expect(said()).toBe('')
  // closed before it was said: it is not said afterwards
  fireEvent.change(box('Second'), { target: { value: '1,000' } })
  fireEvent.change(box('Second'), { target: { value: '7' } })
  vi.advanceTimersByTime(200)
  expect(said()).toBe('')
  view.unmount()
})
