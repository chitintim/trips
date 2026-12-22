/** "1 person", "3 people": the count with the noun that agrees with it. */
export function countOf(n: number, one: string, many: string = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`
}
