// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NOTES_ANCHOR, showNotes } from './showNotes'

afterEach(() => {
  document.body.innerHTML = ''
})

describe('showNotes', () => {
  it('finds the notes by their id, whatever the heading says, and opens all of them', () => {
    document.body.innerHTML = `<main><section id="${NOTES_ANCHOR}"><h2>Pinned notes</h2><button>All notes (3)</button></section></main>`
    const section = document.getElementById(NOTES_ANCHOR)!
    const all = section.querySelector('button')!
    const clicked = vi.fn()
    const scrolled = vi.fn()
    all.addEventListener('click', clicked)
    section.scrollIntoView = scrolled
    showNotes()
    expect(clicked).toHaveBeenCalledTimes(1)
    expect(scrolled).toHaveBeenCalledTimes(1)
  })
})
