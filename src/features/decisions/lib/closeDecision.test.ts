import { describe, it, expect } from 'vitest'
import {
  buildDecisionMetadata,
  followupActionTitle,
  readDecidedOptionId,
  readFollowupActionId,
  resolveDecidedOptionId,
  resolveTieInfo,
  type ResolvableSection,
} from './closeDecision'
import type { OptionVote } from '../../../lib/queries/usePlanning'

function vote(overrides: Partial<OptionVote> & { option_id: string; user_id: string }): OptionVote {
  return { id: `${overrides.option_id}-${overrides.user_id}`, rank: null, created_at: new Date().toISOString(), ...overrides }
}

function section(overrides: Partial<ResolvableSection> = {}): ResolvableSection {
  return {
    status: 'completed',
    metadata: null,
    voting_method: 'single',
    options: [
      { id: 'a', status: 'available' },
      { id: 'b', status: 'available' },
    ],
    ...overrides,
  }
}

describe('buildDecisionMetadata', () => {
  it('merges the stamp without dropping existing keys (decision_shape survives a close)', () => {
    const merged = buildDecisionMetadata({ decision_shape: 'vote' }, { decided_option_id: 'a' })
    expect(merged).toEqual({ decision_shape: 'vote', decided_option_id: 'a' })
  })

  it('handles null/array/scalar existing metadata safely', () => {
    expect(buildDecisionMetadata(null, { decided_option_id: 'a' })).toEqual({ decided_option_id: 'a' })
    expect(buildDecisionMetadata([1, 2] as never, { decided_option_id: 'a' })).toEqual({ decided_option_id: 'a' })
  })
})

describe('readDecidedOptionId / readFollowupActionId', () => {
  it('reads the stamps back and returns null when absent or wrong-typed', () => {
    expect(readDecidedOptionId({ decided_option_id: 'a' })).toBe('a')
    expect(readDecidedOptionId({ decided_option_id: 7 } as never)).toBeNull()
    expect(readDecidedOptionId(null)).toBeNull()
    expect(readFollowupActionId({ followup_action_id: 'act-1' })).toBe('act-1')
    expect(readFollowupActionId({})).toBeNull()
  })
})

describe('resolveTieInfo', () => {
  it('returns the leading option and ignores cancelled options', () => {
    const s = section({
      status: 'in_progress',
      options: [
        { id: 'a', status: 'available' },
        { id: 'b', status: 'cancelled' },
      ],
    })
    const votes = [vote({ option_id: 'a', user_id: 'u1' }), vote({ option_id: 'b', user_id: 'u2' }), vote({ option_id: 'b', user_id: 'u3' })]
    expect(resolveTieInfo(s, votes)).toEqual({ tied: false, pickedOptionId: 'a', tiedOptionIds: ['a'] })
  })

  it('returns null when nobody has voted', () => {
    expect(resolveTieInfo(section(), [])).toEqual({ tied: false, pickedOptionId: null, tiedOptionIds: [] })
  })

  it('flags a tie, reports the tied options and which one the tie-break picks (lowest order_index)', () => {
    const s = section({
      status: 'in_progress',
      options: [
        { id: 'b', status: 'available', order_index: 1 },
        { id: 'a', status: 'available', order_index: 0 },
      ],
    })
    const votes = [vote({ option_id: 'a', user_id: 'u1' }), vote({ option_id: 'b', user_id: 'u2' })]
    const info = resolveTieInfo(s, votes)
    expect(info.tied).toBe(true)
    expect(info.pickedOptionId).toBe('a')
    expect([...info.tiedOptionIds].sort()).toEqual(['a', 'b'])
  })

  it('ignores a recorded stamp (the sheet shows the live tally, not the old result)', () => {
    const s = section({ status: 'completed', metadata: { decided_option_id: 'b' } })
    expect(resolveTieInfo(s, [vote({ option_id: 'a', user_id: 'u1' })]).pickedOptionId).toBe('a')
  })
})

describe('resolveDecidedOptionId', () => {
  it('returns null for open sections regardless of votes', () => {
    const s = section({ status: 'in_progress' })
    expect(resolveDecidedOptionId(s, [vote({ option_id: 'a', user_id: 'u1' })])).toBeNull()
  })

  it('prefers the explicit metadata stamp (organizer override) over the tally leader', () => {
    const s = section({ metadata: { decided_option_id: 'b' } })
    const votes = [vote({ option_id: 'a', user_id: 'u1' }), vote({ option_id: 'a', user_id: 'u2' })]
    expect(resolveDecidedOptionId(s, votes)).toBe('b')
  })

  it('ignores a stamp pointing at an option that no longer exists and falls back to the tally', () => {
    const s = section({ metadata: { decided_option_id: 'gone' } })
    expect(resolveDecidedOptionId(s, [vote({ option_id: 'a', user_id: 'u1' })])).toBe('a')
  })

  it('falls back to the tally leader for legacy closed sections with no stamp', () => {
    expect(resolveDecidedOptionId(section(), [vote({ option_id: 'b', user_id: 'u1' })])).toBe('b')
  })
})

describe('followupActionTitle', () => {
  it('quotes the winner title', () => {
    expect(followupActionTitle('Chalet Bergerie')).toBe('Book "Chalet Bergerie"')
  })
})

describe('resolveDecidedOptionId counts only people who still count', () => {
  const section = { status: 'completed', metadata: null, voting_method: 'single', options: [{ id: 'a', status: 'available', order_index: 0 }, { id: 'b', status: 'available', order_index: 1 }] }
  const votes = [
    { option_id: 'a', user_id: 'stays' },
    { option_id: 'b', user_id: 'left1' },
    { option_id: 'b', user_id: 'left2' },
  ] as never
  const people = [
    { user_id: 'stays', active: true, confirmation_status: 'confirmed' },
    { user_id: 'left1', active: false, confirmation_status: 'confirmed' },
    { user_id: 'left2', active: true, confirmation_status: 'declined' },
  ]
  it('ignores the votes of people who are out, unless the people are not loaded', () => {
    expect(resolveDecidedOptionId(section, votes, people)).toBe('a')
    expect(resolveDecidedOptionId(section, votes, [])).toBe('b')
    expect(resolveDecidedOptionId(section, votes)).toBe('b')
  })
})
