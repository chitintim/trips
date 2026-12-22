/** What a number box with step="0.01" refused. "10.500" is 10.5 and passes. */
export function moreThanTwoDecimals(text: string): boolean {
  const n = Number(text)
  return Number.isFinite(n) && Math.abs(n * 100 - Math.round(n * 100)) > 1e-6
}
