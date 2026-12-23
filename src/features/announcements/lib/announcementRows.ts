/** The admin announcement form's two writes. `endsAt` is the end of the chosen day. */
export function buildNewAnnouncement(form: { title: string; body_md: string }, endsAt: string, userId: string) {
  return { title: form.title.trim(), body_md: form.body_md.trim(), ends_at: endsAt, created_by: userId }
}

export function buildAnnouncementPatch(form: { body_md: string }, endsAt: string) {
  return { body_md: form.body_md.trim(), ends_at: endsAt }
}
