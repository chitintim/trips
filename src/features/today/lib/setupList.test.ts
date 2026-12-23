import { describe, expect, it } from 'vitest'
import { setupRows } from './setupList'

const none = { asking: false, places: null, replyBy: false, people: 1, taken: 0, questions: 0 }
const open = (f: Parameters<typeof setupRows>[0]) => setupRows(f).filter((r) => !r.done).map((r) => r.title)

describe('setupRows', () => {
  it('ticks from the data', () => {
    expect(open(none)).toHaveLength(5)
    expect(open({ asking: true, places: 8, replyBy: true, people: 8, taken: 8, questions: 1 })).toEqual([])
    expect(open({ ...none, people: 2 })).not.toContain('Invite people')
  })
  it('keeps "Invite more people" while places are free', () => {
    expect(open({ asking: true, places: 8, replyBy: true, people: 3, taken: 2, questions: 1 })).toEqual(['Invite more people'])
    expect(open({ asking: true, places: 8, replyBy: true, people: 1, taken: 1, questions: 1 })).toEqual(['Invite people'])
  })
})
