// @vitest-environment happy-dom
import { createElement } from 'react'
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { ChatMarkdown } from './markdown'

afterEach(cleanup)

const TEXT = `Meet at [the hut](https://example.test/hut), **early**.

- the \`map\`
- [to the plan](/trips)

> quiet`

const draw = (text: string, className?: string) => createElement(ChatMarkdown, { children: text, className })
const elements = (root: HTMLElement) => [...root.querySelectorAll('*')]

it('keeps every element it has drawn when it is drawn again with the same text, so a link keeps the focus', () => {
  const view = render(draw(TEXT))
  const before = elements(view.container)
  const link = view.getByText('the hut')
  link.focus()

  view.rerender(draw(TEXT))
  view.rerender(draw(TEXT, 'text-meta'))

  const after = elements(view.container)
  expect(after.length).toBe(before.length)
  expect(after.filter((el, i) => el !== before[i]).map((el) => el.tagName)).toEqual([])
  expect(document.activeElement).toBe(link)
})

it('keeps the earlier paragraphs and their links while a reply is still arriving', () => {
  const view = render(draw(TEXT))
  const before = elements(view.container)
  const link = view.getByText('the hut')
  link.focus()

  for (const more of [' and', ' and dry.\n\nBring a torch', ' and dry.\n\nBring a torch and [a map](https://example.test/map).']) view.rerender(draw(TEXT + more))

  const after = elements(view.container)
  expect(after.length).toBeGreaterThan(before.length)
  expect(before.filter((el) => !el.isConnected).map((el) => el.tagName)).toEqual([])
  expect(document.activeElement).toBe(link)
})
