/**
 * The ONE tools array: identical for every user and every turn (prompt-cache
 * prefix). Permissions are enforced when a tool runs, never by hiding it.
 */
import type { AnthropicToolDef } from '../_shared/anthropic.ts'
import type { ToolModule } from './tools/types.ts'
import { READ_TOOLS } from './tools/read/index.ts'
import { PROPOSE_TOOLS } from './tools/propose/index.ts'
import { toApiSchema } from './toolSchema.ts'

export const ALL_TOOLS: ToolModule[] = [...READ_TOOLS, ...PROPOSE_TOOLS]

export const TOOL_BY_NAME = new Map(ALL_TOOLS.map((t) => [t.name, t]))

export function buildToolDefs(): AnthropicToolDef[] {
  return [
    ...ALL_TOOLS.map((t) => ({ name: t.name, description: t.description, input_schema: toApiSchema(t.inputSchema) as Record<string, unknown> })),
  ]
}

export function statusLabelFor(name: string): string {
  return TOOL_BY_NAME.get(name)?.statusLabel ?? 'Working on it…'
}
