// "Has this person answered?" is one definition (_shared/answers), read the same way by the reminder draft and by the linked to-do reminders.
import { assertEquals } from 'jsr:@std/assert@1'
import { readSectionVoters } from '../auto-chase/collectActions.ts'
import { FakeDb } from '../auto-chase/testing.ts'
import { supabaseNudgeReader } from './facts.ts'

const db = () =>
  new FakeDb({
    planning_sections: [
      { id: 'group', metadata: null, voting_method: 'single' },
      { id: 'own', metadata: { decision_shape: 'personal' }, voting_method: 'single' },
    ],
    options: [
      { id: 'g1', section_id: 'group', status: 'available' },
      { id: 'gone', section_id: 'group', status: 'cancelled' },
      { id: 'o1', section_id: 'own', status: 'available' },
    ],
    // u1: an old pick on a group choice; u2: only a vote on a removed option; u3: a vote left from before the question became Own choice
    option_votes: [{ id: 'v2', option_id: 'gone', user_id: 'u2' }, { id: 'v3', option_id: 'o1', user_id: 'u3' }],
    selections: [{ id: 's1', option_id: 'g1', user_id: 'u1' }],
    // u4: "No preference" answers the group choice, not the own one
    question_passes: [
      { section_id: 'group', user_id: 'u4', kind: 'no_preference' },
      { section_id: 'own', user_id: 'u4', kind: 'no_preference' },
    ],
  })

const EXPECTED = { group: ['u1', 'u4'], own: [] as string[] }

Deno.test('the reminder draft: who has answered, by the shared definition', async () => {
  const reader = supabaseNudgeReader(db())
  for (const [section, who] of Object.entries(EXPECTED)) {
    for (const user of ['u1', 'u2', 'u3', 'u4']) assertEquals(await reader.hasAnswered(section, user), who.includes(user), `${section} ${user}`)
  }
})

Deno.test('linked to-do reminders: who has answered, by the shared definition', async () => {
  const voters = await readSectionVoters(db(), ['group', 'own'])
  for (const [section, who] of Object.entries(EXPECTED)) assertEquals([...(voters.get(section) ?? [])].sort(), who, section)
})
