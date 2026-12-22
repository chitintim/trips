// The model request ingest sends. Pure, so the offline tests check the real request (_shared/apiSchemas.test.ts).

import { MODEL_INGEST, type AnthropicContentBlock, type AnthropicRequestOptions } from '../_shared/anthropic.ts'
import { IngestResultJsonSchema } from '../_shared/contracts/ingestResult.ts'
import { jsonAnswerInstruction } from '../_shared/promptedJson.ts'
import { SYSTEM_PROMPT_STATIC } from './prompt.ts'

export function buildIngestRequest(content: AnthropicContentBlock[]): AnthropicRequestOptions {
  return {
    model: MODEL_INGEST,
    max_tokens: 8192,
    // No `output_config.format`: this schema does not compile (see _shared/promptedJson.ts).
    system: [{ type: 'text', text: SYSTEM_PROMPT_STATIC + jsonAnswerInstruction(IngestResultJsonSchema.schema), cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content }],
    output_config: { effort: 'low' },
  }
}
