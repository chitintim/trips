import { describe, it, expect } from 'vitest'
import { itemRef, resolveSelectedItem } from './selectedItem'
import type { PlanItem } from './planItems'

const item = (over: Partial<PlanItem>): PlanItem => ({ id: 'x', optionId: null, eventId: null, title: 'Item', date: null, ...over }) as PlanItem

describe('resolveSelectedItem', () => {
  it('returns the current version of the item, so an edit shows at once', () => {
    const before = item({ id: 'o1', optionId: 'o1', title: 'Old title' })
    const ref = itemRef(before)
    const after = item({ id: 'o1', optionId: 'o1', title: 'New title', date: '2027-01-12' })
    expect(resolveSelectedItem([item({ id: 'z' }), after], ref)?.title).toBe('New title')
  })

  it('follows an option that was put on the plan into the event that now stands for it', () => {
    const ref = itemRef(item({ id: 'o1', optionId: 'o1' }))
    const event = item({ id: 'e9', optionId: 'o1', eventId: 'e9', date: '2027-01-12' })
    expect(resolveSelectedItem([event], ref)?.id).toBe('e9')
  })

  it('follows an event by its event id', () => {
    const ref = itemRef(item({ id: 'old-id', eventId: 'e1' }))
    expect(resolveSelectedItem([item({ id: 'e1', eventId: 'e1' })], ref)?.id).toBe('e1')
  })

  it('returns null when the item is gone (the sheet closes), and for no reference', () => {
    expect(resolveSelectedItem([item({ id: 'a' })], itemRef(item({ id: 'o1', optionId: 'o1' })))).toBeNull()
    expect(resolveSelectedItem([item({ id: 'a' })], null)).toBeNull()
    expect(resolveSelectedItem([], itemRef(item({ id: 'o1' })))).toBeNull()
  })
})
