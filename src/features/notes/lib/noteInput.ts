/** The row the note composer posts. */
export function buildNoteInput<T extends string>(userId: string, values: { noteType: T; content: string }) {
  return { user_id: userId, note_type: values.noteType, content: values.content.trim() }
}
