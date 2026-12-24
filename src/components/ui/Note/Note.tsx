export interface NoteProps {
  children: string
  tone?: 'plain' | 'warn'
  id?: string
}

/** An explanation or a warning under something. 14px is for one short line: from 120 characters it is read at 16px. */
export function Note({ children, tone = 'plain', id }: NoteProps) {
  return (
    <p id={id} className={`${children.length >= 120 ? 'text-body' : 'text-meta'} ${tone === 'warn' ? 'text-[var(--text-warn)]' : 'text-[var(--text-secondary)]'}`}>
      {children}
    </p>
  )
}
