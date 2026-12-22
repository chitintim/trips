import { describe, it, expect } from 'vitest'
import { availableIntents, MEMBER_HAPPENING_HINT } from '../../plan/lib/addFlow'
import { addSheetItems, type AddSheetFacts, type AddSheetKey } from './addSheetItems'

const me = (confirmation_status: string, active = true) => ({ user_id: 'u1', active, confirmation_status })

/** Facts as the screen builds them: intents come from the same rule `useAddIntents` uses. */
function facts(o: { organiser?: boolean; status?: string | null; finished?: boolean; frozen?: boolean; archived?: boolean; canSuggest?: boolean }): AddSheetFacts {
  const { organiser = false, status = 'confirmed', finished = false, frozen = false, archived = false, canSuggest = true } = o
  const out = status === 'declined' || status === 'cancelled'
  return {
    intents: archived ? [] : availableIntents(organiser, finished, canSuggest && !out && !finished, status !== null && !out),
    isMember: !organiser,
    canManage: organiser,
    archived,
    moneyLocked: frozen || archived,
    finished,
    me: status === null ? null : me(status),
  }
}

const ALL: AddSheetKey[] = ['expense', 'happening', 'question', 'idea', 'todo', 'note']

describe('addSheetItems', () => {
  it.each<[string, Parameters<typeof facts>[0], AddSheetKey[]]>([
    ['organiser', { organiser: true }, ALL],
    ['person on the trip', {}, ['expense', 'happening', 'idea', 'todo', 'note']],
    ['person who cannot suggest ideas', { canSuggest: false }, ['expense', 'happening', 'todo', 'note']],
    ['not replied yet', { status: 'pending' }, ['expense', 'happening', 'idea', 'todo', 'note']],
    ['on the waitlist', { status: 'waitlist' }, ['expense', 'happening', 'idea', 'todo', 'note']],
    ["said they can't make it", { status: 'declined' }, ['expense', 'note']],
    ['cancelled', { status: 'cancelled' }, ['expense', 'note']],
    ['finished trip, organiser', { organiser: true, finished: true }, ['expense', 'happening', 'note']],
    ['finished trip, person', { finished: true }, ['expense', 'note']],
    ['frozen balances, organiser', { organiser: true, frozen: true }, ALL.slice(1)],
    ['frozen balances, person', { frozen: true }, ['happening', 'idea', 'todo', 'note']],
    ['frozen and finished, person', { frozen: true, finished: true }, ['note']],
    ['archived, organiser', { organiser: true, archived: true }, []],
    ['archived, person', { archived: true }, []],
    ['not on the trip, running it (site admin)', { organiser: true, status: null }, ['expense', 'happening', 'question', 'idea']],
    ['not on the trip, not running it', { status: null, canSuggest: false }, []],
  ])('%s', (_name, o, keys) => {
    expect(addSheetItems(facts(o)).map((i) => i.key)).toEqual(keys)
  })

  it('tells a member that what they add is their own', () => {
    const hint = (organiser: boolean) => addSheetItems(facts({ organiser })).find((i) => i.key === 'happening')!.hint
    expect(hint(false)).toBe(MEMBER_HAPPENING_HINT)
    expect(hint(true)).not.toBe(MEMBER_HAPPENING_HINT)
  })

  it('offers somebody removed from the trip nothing of their own', () => {
    expect(addSheetItems({ ...facts({ canSuggest: false }), intents: [], me: me('confirmed', false) })).toEqual([])
  })
})
