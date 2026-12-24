// The model request nudge-draft sends, and the reading of its answer. Pure, so the offline tests check the real request.

import { MODEL_NUDGE_DRAFT, type AnthropicRequestOptions } from '../_shared/anthropic.ts'
import { AiCallError } from '../_shared/aiError.ts'
import { NudgeDraftResponseSchema, NudgeDraftResponseJsonSchema } from '../_shared/contracts/nudgeDraft.ts'

const SYSTEM_PROMPT_STATIC = `You write short, friendly nudge messages that a trip organizer sends to a friend over WhatsApp to unblock trip planning. Rules:

- 1-3 sentences, warm and casual, never guilt-trippy or formal. Emojis: at most one, only if it fits.
- Mention the specific thing they need to do (vote, RSVP, claim their items, pay someone back) and any relevant detail provided (deadline, amount, poll name).
- Include the deep link you are given VERBATIM at the end of the message so they can act in one tap. Do not invent or alter the link, and never write any other link or web address.
- Write in the first person as the organizer ("Hey Alex! Quick one -- ...").
- Respect any tone hint provided.
- Never say how late something is. Never ask for a passport number, a code, an address or any other personal detail. Never mention other people who have or haven't done it.
- Fill the response schema exactly: message (the full text incl. link), deep_link (echo the link you were given), blocker_type and target_user_id (echo the values you were given).`

export function buildNudgeRequest(userPrompt: string): AnthropicRequestOptions {
  return {
    // Haiku 5.5, text only. Thinking counts toward max_tokens, so leave room for it above the ~300-token draft even at effort low.
    model: MODEL_NUDGE_DRAFT,
    max_tokens: 2048,
    system: [{ type: 'text', text: SYSTEM_PROMPT_STATIC, cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content: userPrompt }],
    output_config: {
      effort: 'low',
      format: { type: 'json_schema', schema: NudgeDraftResponseJsonSchema.schema as Record<string, unknown> },
    },
  }
}

/** The drafted words. The model's echo of the link and ids is not read, so a mistyped id cannot sink a paid draft. */
export function readNudgeMessage(text: string): string {
  try {
    const { message } = NudgeDraftResponseSchema.pick({ message: true }).parse(JSON.parse(text))
    if (message.trim()) return message
  } catch {
    // Falls through to the one plain error.
  }
  throw new AiCallError('unreadable', 'response did not match NudgeDraftResponse', "Couldn't draft that message. Please try again.")
}
