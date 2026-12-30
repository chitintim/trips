// @vitest-environment happy-dom
import { createElement, useLayoutEffect, StrictMode } from 'react'
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { useStepTitle } from './useStepTitle'

afterEach(cleanup)

function Title({ step }: { step: string }) {
  const title = useStepTitle(step)
  return createElement('h1', { ref: title }, step)
}

/** Its layout effect runs after its child's and before any later (passive) effect: what it sees is what is true in the turn the step is drawn. */
function Screen({ step, seen }: { step: string; seen: string[] }) {
  useLayoutEffect(() => {
    const at = document.activeElement
    seen.push(`${at?.tagName} ${at?.tagName === 'H1' ? at.textContent : ''}`)
  }, [step, seen])
  return createElement('div', null, createElement(Title, { step }), createElement('input', { 'aria-label': 'Email' }))
}

describe('useStepTitle', () => {
  it('has the focus on the title in the same turn as the step is drawn, so nothing typed afterwards can be taken from its box', () => {
    const seen: string[] = []
    const view = render(createElement(Screen, { step: 'Create your account', seen }))
    view.rerender(createElement(Screen, { step: 'Check your email', seen }))
    expect(seen).toEqual(['H1 Create your account', 'H1 Check your email'])
  })

  it('still ends on the title under strict mode', () => {
    render(createElement(StrictMode, null, createElement(Screen, { step: 'Create your account', seen: [] })))
    expect(document.activeElement?.tagName).toBe('H1')
  })
})
