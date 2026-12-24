export const RULES: ReadonlyArray<readonly [string, RegExp, string]>
export const NEXT_RULES: ReadonlyArray<readonly [string, RegExp, string]>
export function checkText(text: string, file?: string, options?: { next?: boolean }): Array<{ line: number; rule: string; found: string; use: string }>
