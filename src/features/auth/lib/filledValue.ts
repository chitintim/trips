/**
 * What is in a box at this moment. A password manager can fill a box without the page hearing of it (no input event), so
 * the sign-in, sign-up and reset forms read their boxes when submitted, and read them before setting any state: a redraw
 * would put the old state back into the box.
 */
export function filledValue(form: EventTarget | null, name: string): string {
  const box = (form as HTMLFormElement | null)?.elements.namedItem(name)
  return box instanceof HTMLInputElement ? box.value : ''
}

/** Moves to the first box, in the order given, that has something wrong with it. */
export function focusFirstProblem(form: EventTarget | null, problems: ReadonlyArray<readonly [name: string, problem: string | null]>): void {
  const first = problems.find(([, problem]) => problem)
  if (!first) return
  const box = (form as HTMLFormElement | null)?.elements.namedItem(first[0])
  if (box instanceof HTMLInputElement) box.focus()
}
