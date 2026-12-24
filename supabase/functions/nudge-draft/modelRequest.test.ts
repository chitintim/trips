// The request nudge-draft sends, held to the shapes proven on live (_shared/apiSchemas.test.ts checks the schema). No network.
import { assert, assertEquals, assertThrows } from 'jsr:@std/assert@1'
import { AiCallError } from '../_shared/aiError.ts'
import { buildMessageBody } from '../_shared/anthropic.ts'
import { NudgeDraftResponseJsonSchema } from '../_shared/contracts/nudgeDraft.ts'
import { buildNudgeRequest, readNudgeMessage } from './modelRequest.ts'

Deno.test('the nudge request: Haiku 5.5, low effort, one small strict schema, no sampling or thinking settings', () => {
  const request = buildNudgeRequest('draft it')
  const body = buildMessageBody(request, request.model!) as Record<string, unknown>
  assertEquals(Object.keys(body).sort(), ['max_tokens', 'messages', 'model', 'output_config', 'system'])
  assertEquals([body.model, body.max_tokens], ['claude-haiku-5-5', 2048])
  assertEquals(body.messages, [{ role: 'user', content: 'draft it' }])
  assertEquals(body.output_config, { effort: 'low', format: { type: 'json_schema', schema: NudgeDraftResponseJsonSchema.schema } })
})

Deno.test('only the message is read from the answer', () => {
  assertEquals(readNudgeMessage('{"message":"Hi Sam","deep_link":"x","blocker_type":"?","target_user_id":"mistyped"}'), 'Hi Sam')
  for (const bad of ['', 'Hi Sam', '{}', '{"message":"  "}']) assertThrows(() => readNudgeMessage(bad), AiCallError)
})

Deno.test('the rules tell the model not to count lateness, ask for personal details or name others', () => {
  const system = JSON.stringify(buildNudgeRequest('x').system)
  for (const rule of ['Never say how late something is.', 'Never ask for a passport number, a code, an address or any other personal detail.', "Never mention other people who have or haven't done it."]) assert(system.includes(rule), rule)
})

