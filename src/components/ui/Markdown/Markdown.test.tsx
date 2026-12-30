// @vitest-environment happy-dom
import { createElement } from 'react'
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { Markdown } from './Markdown'

afterEach(cleanup)

const TEXT = `# Plan

Meet at [the hut](https://example.test/hut), **early**.

- https://example.test/map
- [x] booked

> quiet

| a | b |
|---|---|
| 1 | 2 |

\`one\`

\`\`\`
two
\`\`\`

---`

it('keeps every element it has drawn when it is drawn again with the same text, so a link keeps the focus', () => {
  const view = render(createElement(Markdown, null, TEXT))
  const before = [...view.container.querySelectorAll('*')]
  const link = view.getByText('the hut')
  link.focus()

  view.rerender(createElement(Markdown, null, TEXT))
  view.rerender(createElement(Markdown, { className: 'text-meta', children: TEXT }))

  const after = [...view.container.querySelectorAll('*')]
  expect(after.length).toBe(before.length)
  expect(after.filter((el, i) => el !== before[i]).map((el) => el.tagName)).toEqual([])
  expect(document.activeElement).toBe(link)
})
