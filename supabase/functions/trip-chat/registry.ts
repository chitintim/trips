/**
 * The ONE tools array: identical for every user and every turn (prompt-cache
 * prefix). Permissions are enforced when a tool runs, never by hiding it. The one
 * exception: the newer actions (MORE_ACTION_TOOLS) are left out while changes
 * from chat are off for the trip (two variants of the prefix at most).
 */
import type { AnthropicToolDef } from '../_shared/anthropic.ts'
import type { ToolModule } from './tools/types.ts'
import { READ_TOOLS } from './tools/read/index.ts'
import { MORE_ACTION_TOOLS, PROPOSE_TOOLS } from './tools/propose/index.ts'
import { toApiSchema } from './toolSchema.ts'

export const ALL_TOOLS: ToolModule[] = [...READ_TOOLS, ...PROPOSE_TOOLS]

export const TOOL_BY_NAME = new Map(ALL_TOOLS.map((t) => [t.name, t]))

export function buildToolDefs(opts: { actions?: boolean } = {}): AnthropicToolDef[] {
  const tools = opts.actions === false ? ALL_TOOLS.filter((t) => !MORE_ACTION_TOOLS.includes(t)) : ALL_TOOLS
  return tools.map((t) => ({ name: t.name, description: t.description, input_schema: toApiSchema(t.inputSchema) as Record<string, unknown> }))
}

export function statusLabelFor(name: string): string {
  return TOOL_BY_NAME.get(name)?.statusLabel ?? 'Working on it…'
}
