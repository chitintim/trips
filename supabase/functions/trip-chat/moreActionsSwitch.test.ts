/** TRIP_CHAT_MORE_ACTIONS: the switch for the five newer actions only, in every combination with the actions switch. */
import { assert, assertEquals } from 'jsr:@std/assert@1'
import { capabilitiesText } from './context.ts'
import { moreActionsOn } from './flags.ts'
import { STATIC_SYSTEM, STATIC_SYSTEM_WITHOUT_MORE } from './prompt.ts'
import { buildToolDefs, toolFor, toolNames } from './registry.ts'
import { MORE_ACTION_TOOLS } from './tools/propose/index.ts'
import type { ChatViewer } from './tools/types.ts'

const FIVE = ['propose_claim_items', 'propose_edit_todo', 'propose_not_there', 'propose_record_payment', 'propose_rsvp']

Deno.test('unset means on; only an explicit off turns the five off', () => {
  for (const v of [undefined, null, '', ' ', 'on', 'true', 'yes']) assert(moreActionsOn(v), `${v}`)
  for (const v of ['off', 'OFF', ' off ', 'false', '0']) assert(!moreActionsOn(v), v)
})

Deno.test('tool list in each switch combination', () => {
  const all = buildToolDefs({ actions: true, more: true }).map((t) => t.name)
  assertEquals(MORE_ACTION_TOOLS.map((t) => t.name).sort(), FIVE)
  assertEquals(buildToolDefs().map((t) => t.name), all)
  const without = all.filter((n) => !FIVE.includes(n))
  assertEquals(without.length, all.length - 5)
  for (const opts of [{ actions: true, more: false }, { actions: false, more: true }, { actions: false, more: false }]) {
    assertEquals(buildToolDefs(opts).map((t) => t.name), without, JSON.stringify(opts))
  }
  assertEquals(toolNames(false), without)
  for (const name of FIVE) {
    assert(toolFor(name, true))
    assertEquals(toolFor(name, false), undefined)
  }
  assert(toolFor('propose_add_todo', false) && toolFor('open_screen', false))
})

Deno.test('the system prompt and the capabilities line do not mention the five while they are off', () => {
  for (const words of ['Are you coming?', 'payment the person themselves', 'target "people"']) {
    assert(STATIC_SYSTEM.includes(words), words)
    assert(!STATIC_SYSTEM_WITHOUT_MORE.includes(words), words)
  }
  assert(STATIC_SYSTEM_WITHOUT_MORE.includes('settle or mark payments for someone, change reminder settings, send messages, or answer/vote/tick for another person.'))

  const viewer = { isOut: false, canManageTrip: true } as ChatViewer
  const newer = /Are you coming|on a receipt|record a payment|due date of their own|payment they made/
  for (const actions of [true, false]) {
    for (const v of [viewer, { ...viewer, isOut: true }]) {
      assert(!newer.test(capabilitiesText(v, actions, false, false)), `actions ${actions}, out ${v.isOut}`)
    }
  }
  assert(newer.test(capabilitiesText(viewer, true, false, true)))
})
