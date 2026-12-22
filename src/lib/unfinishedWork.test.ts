// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { hasUnfinishedWork, markUnsaved } from './unfinishedWork'

vi.mock('../components/ui/Modal/modalStack', () => ({ openModalCount: () => 1 }))

describe('hasUnfinishedWork', () => {
  it('an open sheet holds a reload only when it has fields; unsaved changes always do', () => {
    document.body.innerHTML = '<div role="dialog"><p>Loading</p></div>'
    expect(hasUnfinishedWork()).toBe(false)
    const release = markUnsaved()
    expect(hasUnfinishedWork()).toBe(true)
    release()
    document.body.innerHTML = '<div role="dialog"><input /></div>'
    expect(hasUnfinishedWork()).toBe(true)
  })
})
