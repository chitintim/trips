// Shared size budget for one tool result sent to the model. Read tools keep their JSON under this
// by emitting summary fields first and list rows until the budget is used, then a `truncated` marker.
// Nothing ever slices the serialised JSON string (that dropped the decisive parts and left invalid JSON).
export const TOOL_RESULT_BUDGET_CHARS = 7500

/** Says a list was cut: how many rows are shown and how many exist. */
export type Truncated = { shown: number; total: number }
