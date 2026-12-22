// JSON answers WITHOUT the API's structured outputs. `output_config.format` compiles the schema into a grammar, and a
// schema with many shapes (ingest's four kinds, reorganize's ten actions) is refused: 400 "The compiled grammar is too
// large". That limit cannot be computed offline and the documented counts (optional properties, unions) do not predict
// it, so for those two the schema goes into the system prompt as text and Zod checks the answer.

/** The end of a system prompt: the shape to answer in. */
export function jsonAnswerInstruction(schema: unknown): string {
  return `

ANSWER FORMAT: reply with ONE JSON object and nothing else (no prose, no code fences). It must match this JSON Schema: include every property listed in "required", add no property the schema does not list, and never write null unless the schema's type allows it (leave the property out instead).
<json_schema>
${JSON.stringify(schema)}
</json_schema>`
}

/** The JSON object in the model's text, tolerating a code fence or a stray sentence round it. Throws when there is none. */
export function parseJsonAnswer(text: string): unknown {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end < start) throw new SyntaxError('no JSON object in the answer')
  return JSON.parse(text.slice(start, end + 1))
}
