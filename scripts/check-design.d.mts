export const RULES: ReadonlyArray<readonly [string, RegExp, string]>
export function checkText(text: string, file?: string): Array<{ line: number; rule: string; found: string; use: string }>
