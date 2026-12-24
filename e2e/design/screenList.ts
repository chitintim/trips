/** "4-6,64" -> [4, 5, 6, 64]. Anything else stops the run: a typo must not quietly measure fewer screens. */
export function screenNumbers(value: string, known: ReadonlyArray<number>, name = 'GATE_SCREENS'): number[] {
  const out = value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .flatMap((part) => {
      const found = /^(\d+)(?:-(\d+))?$/.exec(part)
      const from = Number(found?.[1])
      const to = Number(found?.[2] ?? found?.[1])
      if (!found || to < from) throw new Error(`${name}: "${part}" is not a screen number or a range such as 4-6`)
      const numbers = known.filter((nn) => nn >= from && nn <= to)
      if (!numbers.length) throw new Error(`${name}: no screen in "${part}"`)
      return numbers
    })
  return out
}
