// Offline guard for what mocked tests never see: the Anthropic API rejects schemas outside its rules with a 400, so
// every real request fails. ingest and reorganize-plan shipped that way. This walks EVERY schema any function sends
// (output formats and tool definitions) against the documented rules:
//   https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules
//   https://platform.claude.com/docs/en/build-with-claude/structured-outputs/later-models
// No network. A new output format must be added to OUTPUT_SCHEMAS (the source scan below fails until it is).
import { assert, assertEquals, assertThrows } from 'jsr:@std/assert@1'
import { IngestResultJsonSchema } from './contracts/ingestResult.ts'
import { ReceiptParseResultJsonSchema } from './contracts/receiptParseResult.ts'
import { NudgeDraftResponseJsonSchema } from './contracts/nudgeDraft.ts'
import { ReorganizeActionsJsonSchema } from './contracts/aiProposal.ts'
import { buildToolDefs } from '../trip-chat/registry.ts'
import { buildIngestRequest } from '../ingest/modelRequest.ts'
import { buildReorganizeRequest, withoutNulls } from '../reorganize-plan/modelRequest.ts'
import { buildReceiptRequest } from '../parse-receipt/receiptRequest.ts'
import { buildMessageBody, type AnthropicRequestOptions } from './anthropic.ts'
import { parseJsonAnswer } from './promptedJson.ts'

type Json = Record<string, unknown>
const isObj = (v: unknown): v is Json => v !== null && typeof v === 'object' && !Array.isArray(v)

// Sent as `output_config.format`, so the API compiles them into a grammar.
const OUTPUT_SCHEMAS: Record<string, { schema: unknown }> = {
  ReceiptParseResultJsonSchema,
  NudgeDraftResponseJsonSchema,
}
// Sent only as text in the system prompt: as formats they are refused ("The compiled grammar is too large").
const PROMPTED_SCHEMAS: Record<string, { schema: unknown }> = {
  IngestResultJsonSchema,
  ReorganizeActionsJsonSchema,
}

// A whitelist: oneOf, not, minimum, maximum, multipleOf, minLength, maxLength, maxItems, nullable and every other
// keyword the API rejects (or silently ignores) fail here.
const KEYWORDS = new Set([
  'type', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'const', 'anyOf', 'allOf',
  '$ref', '$defs', 'definitions', 'default', 'format', 'pattern', 'minItems', 'description', 'title',
])
const TYPES = new Set(['object', 'array', 'string', 'integer', 'number', 'boolean', 'null'])
const FORMATS = new Set(['date-time', 'time', 'date', 'duration', 'email', 'hostname', 'uri', 'ipv4', 'ipv6', 'uuid'])
// Limits per request, summed over all JSON output and strict tool schemas (models up to the 5.5 generation).
const MAX_OPTIONAL = 24
const MAX_UNIONS = 16

/** Throws on the first broken rule; returns what counts against the two limits. */
function check(root: unknown, name: string): { optional: number; unions: number } {
  const count = { optional: 0, unions: 0 }
  assert(isObj(root) && root.type === 'object', `${name}: the root must be an object`)
  const resolve = (ref: string): Json => {
    const m = /^#\/(\$defs|definitions)\/([^/]+)$/.exec(ref)
    const target = m ? (root[m[1]] as Json | undefined)?.[m[2]] : undefined
    assert(isObj(target), `${name}: $ref "${ref}" has no definition in this schema`)
    return target
  }
  const walk = (node: unknown, path: string, refs: string[]) => {
    assert(isObj(node), `${path}: not a schema object`)
    for (const k of Object.keys(node)) assert(KEYWORDS.has(k), `${path}: unsupported keyword "${k}"`)
    if (node.$ref !== undefined) {
      const ref = node.$ref as string
      assert(!refs.includes(ref), `${path}: recursive $ref`)
      walk(resolve(ref), `${path}->${ref}`, [...refs, ref])
      return
    }
    const types = Array.isArray(node.type) ? (node.type as string[]) : node.type === undefined ? [] : [node.type as string]
    for (const t of types) assert(TYPES.has(t), `${path}: unknown type ${t}`)
    if (Array.isArray(node.type) || node.anyOf) count.unions++
    if (node.anyOf) assert(node.type === undefined && !node.properties, `${path}: anyOf next to type/properties`)
    assert(node.type !== undefined || node.anyOf || node.allOf || node.enum || node.const !== undefined, `${path}: no type`)
    if (node.enum !== undefined) {
      assert(Array.isArray(node.enum) && node.enum.length > 0, `${path}: empty enum`)
      assert(!Array.isArray(node.type), `${path}: enum beside a type list (use anyOf)`)
      for (const e of node.enum) assert(e === null || ['string', 'number', 'boolean'].includes(typeof e), `${path}: complex enum value`)
      assert((node.enum as unknown[]).every((e) => typeof e === node.type), `${path}: enum values must match the type`)
    }
    if (node.format !== undefined) assert(FORMATS.has(node.format as string), `${path}: unsupported format ${node.format}`)
    if (node.pattern !== undefined) {
      const p = node.pattern as string
      new RegExp(p)
      assert(!/\\[1-9bB]|\(\?(=|!|<=|<!)/.test(p), `${path}: pattern uses a backreference, lookaround or word boundary`)
    }
    if (node.minItems !== undefined) assert(node.minItems === 0 || node.minItems === 1, `${path}: minItems may only be 0 or 1`)
    if (types.includes('object')) {
      assertEquals(node.additionalProperties, false, `${path}: additionalProperties must be false`)
      const props = (node.properties ?? {}) as Json
      // The API accepts this, but the model could then only ever return {}.
      assert(Object.keys(props).length > 0, `${path}: object with no properties`)
      const required = (node.required ?? []) as string[]
      for (const r of required) assert(r in props, `${path}: required "${r}" is not a property`)
      count.optional += Object.keys(props).length - required.length
      for (const [k, v] of Object.entries(props)) walk(v, `${path}.${k}`, refs)
    }
    if (types.includes('array')) walk(node.items, `${path}[]`, refs)
    for (const key of ['anyOf', 'allOf'] as const) {
      if (node[key]) (node[key] as unknown[]).forEach((n, i) => walk(n, `${path}.${key}[${i}]`, refs))
    }
  }
  walk(root, name, [])
  return count
}

for (const [name, { schema }] of Object.entries({ ...OUTPUT_SCHEMAS, ...PROMPTED_SCHEMAS })) {
  Deno.test(`schema ${name} obeys the structured-output rules and limits`, () => {
    const { optional, unions } = check(schema, name)
    assert(optional <= MAX_OPTIONAL, `${name}: ${optional} optional properties (limit ${MAX_OPTIONAL})`)
    assert(unions <= MAX_UNIONS, `${name}: ${unions} unions (limit ${MAX_UNIONS})`)
  })
}

/** What the grammar grows with: object shapes, their properties, and choices between objects. */
function grammarSize(node: unknown): { properties: number; objectChoices: number } {
  const size = { properties: 0, objectChoices: 0 }
  const walk = (n: unknown) => {
    if (!isObj(n)) return
    if (Array.isArray(n.anyOf) && n.anyOf.some((b) => isObj(b) && b.type === 'object')) size.objectChoices++
    if (isObj(n.properties)) {
      size.properties += Object.keys(n.properties).length
      Object.values(n.properties).forEach(walk)
    }
    walk(n.items)
    for (const key of ['anyOf', 'allOf']) if (Array.isArray(n[key])) (n[key] as unknown[]).forEach(walk)
  }
  walk(node)
  return size
}

// The receipt schema parse-receipt sent at 534f6aa, the largest one KNOWN to compile on live. These are its measures,
// written down so that growing the schema cannot raise its own ceiling. Raise them only after a real request with the
// bigger schema has succeeded (docs/RUNBOOK.md 1.7, gate 1).
const PROVEN = { properties: 40, optional: 11, unions: 1, enumValues: 4, bytes: 2192 }

function enumValues(node: unknown): number {
  if (Array.isArray(node)) return node.reduce((n: number, v) => n + enumValues(v), 0)
  if (!isObj(node)) return 0
  return Object.entries(node).reduce((n, [k, v]) => n + (k === 'enum' ? (v as unknown[]).length : enumValues(v)), 0)
}

Deno.test('no output format can outgrow the grammar compiler', () => {
  // The API's limit is not published, so anything bigger than the proven schema, or offering a choice of object
  // shapes, goes in the prompt (promptedJson.ts) or in existing fields instead.
  for (const [name, { schema }] of Object.entries(OUTPUT_SCHEMAS)) {
    const { properties, objectChoices } = grammarSize(schema)
    const { optional, unions } = check(schema, name)
    const size = { properties, optional, unions, enumValues: enumValues(schema), bytes: JSON.stringify(schema).length }
    assertEquals(objectChoices, 0, `${name}: a choice between object shapes`)
    // Enum values are compared for the receipt schema only: the nudge schema is a tenth its size and has six, on live.
    for (const k of Object.keys(PROVEN) as (keyof typeof PROVEN)[]) {
      if (k === 'enumValues' && name !== 'ReceiptParseResultJsonSchema') continue
      assert(size[k] <= PROVEN[k], `${name}: ${k} ${size[k]} (proven: ${PROVEN[k]})`)
    }
  }
  for (const [name, { schema }] of Object.entries(PROMPTED_SCHEMAS)) {
    assert(grammarSize(schema).objectChoices > 0, `${name}: has no choice of shapes, so it could be a format again`)
  }
})

/** The request body as the API receives it, for every builder. */
function body(request: AnthropicRequestOptions, stream = false) {
  return buildMessageBody(request, request.model!, stream) as { output_config: Json; system: Array<{ text: string }> }
}

Deno.test('the requests the app builds: who sends a format, and the parameters they send', () => {
  const file = { type: 'text' as const, text: 'x' }
  const receipt = body(buildReceiptRequest(file))
  assertEquals(Object.keys(receipt.output_config).sort(), ['effort', 'format'])
  for (const [request, schema] of [
    [body(buildIngestRequest([file])), IngestResultJsonSchema.schema],
    [body(buildReorganizeRequest('x'), true), ReorganizeActionsJsonSchema.schema],
  ] as const) {
    assertEquals(Object.keys(request.output_config), ['effort'])
    assert(request.system[0].text.includes(JSON.stringify(schema)))
    for (const banned of ['temperature', 'top_p', 'top_k', 'thinking', 'tool_choice', 'tools']) assert(!(banned in request), banned)
  }
})

Deno.test('a prompted answer is read out of its wrapping, and nulls do not sink an action', () => {
  assertEquals(parseJsonAnswer('```json\n{"a":{"b":1}}\n```'), { a: { b: 1 } })
  assertThrows(() => parseJsonAnswer('I cannot read that.'))
  assertThrows(() => parseJsonAnswer('{"a":'))
  assertEquals(withoutNulls({ a: null, b: [null, { c: null, d: 0 }] }), { b: [{ d: 0 }] })
})

Deno.test('every trip-chat tool schema uses only supported keywords', () => {
  // Not strict tools, so the two limits do not apply (toolSchema.test.ts covers what is specific to tools).
  const defs = buildToolDefs()
  assert(defs.length >= 20)
  for (const d of defs) {
    assert(!('strict' in d), `${d.name}: a strict tool would count against the limits; extend this test first`)
    // A tool with no arguments is legitimate; every other rule applies.
    if (Object.keys((d.input_schema.properties ?? {}) as Json).length > 0) check(d.input_schema, d.name)
    else assertEquals(d.input_schema.type, 'object')
  }
})

Deno.test('the checker catches each fault that has shipped', () => {
  const o = (properties: Json) => ({ type: 'object', additionalProperties: false, properties })
  for (const bad of [
    { type: 'object', oneOf: [o({ a: { type: 'string' } })] },
    o({ a: { $ref: '#/definitions/Missing' } }),
    o({ a: { type: 'number', exclusiveMinimum: 0 } }),
    o({ a: { type: 'object' } }),
    o({ a: { type: ['string', 'null'], enum: ['x', null] } }),
  ]) assertThrows(() => check(bad, 'bad'))
  const many = o(Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`p${i}`, { type: ['string', 'null'] }])))
  assertEquals(check(many, 'many'), { optional: 25, unions: 25 })
})

async function* sources(dir: URL): AsyncGenerator<[string, string]> {
  for await (const e of Deno.readDir(dir)) {
    const url = new URL(e.name + (e.isDirectory ? '/' : ''), dir)
    if (e.isDirectory) yield* sources(url)
    else if (e.name.endsWith('.ts') && !e.name.endsWith('.test.ts')) yield [url.pathname.split('/functions/')[1], await Deno.readTextFile(url)]
  }
}

Deno.test('every schema a function sends is one this file checks', async () => {
  // `format` carries exactly `type` and `schema`: an extra key (reorganize-plan sent `name`) is a 400 too.
  const use = /format: \{ type: 'json_schema', schema: (\w+)\.schema as Record<string, unknown>\s*\}/g
  const seen = new Set<string>()
  for await (const [path, text] of sources(new URL('../', import.meta.url))) {
    if (path === '_shared/anthropic.ts') continue // declares the request types
    const matches = [...text.matchAll(use)]
    assertEquals(text.split("'json_schema'").length - 1, matches.length, `${path}: an output format this test cannot check`)
    for (const m of matches) {
      assert(m[1] in OUTPUT_SCHEMAS, `${path}: ${m[1]} is not a schema known to compile (see OUTPUT_SCHEMAS)`)
      seen.add(m[1])
    }
    if (path !== 'trip-chat/registry.ts') assert(!/input_schema:/.test(text), `${path}: a tool definition this test cannot check`)
  }
  assertEquals([...seen].sort(), Object.keys(OUTPUT_SCHEMAS).sort())
})
