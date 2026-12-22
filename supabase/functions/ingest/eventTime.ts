// The model is asked for HH:MM but nothing enforces it on a prompted answer, and the proposal contract accepts only that.
// A time written another way is rewritten; one that cannot be read is left out (the event is still worth keeping).

/** "9:30", "9.30", "7pm", "7:15 p.m." and "19:00" as HH:MM; anything else null. */
export function eventTime(raw: string | null | undefined): string | null {
  const m = /^\s*(\d{1,2})(?:[:.h](\d{2}))?(?::\d{2})?\s*(a\.?m\.?|p\.?m\.?)?\s*$/i.exec(raw ?? '')
  if (!m || (m[2] === undefined && !m[3])) return null // a bare number is not a time
  let hour = Number(m[1])
  const minute = Number(m[2] ?? 0)
  if (m[3]) {
    if (hour < 1 || hour > 12) return null
    hour = (hour % 12) + (m[3].toLowerCase().startsWith('p') ? 12 : 0)
  }
  if (hour > 23 || minute > 59) return null
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}
