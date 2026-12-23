/**
 * The organiser's message is written as Markdown and shown on the invitation as plain text: take the marks out. Small on purpose, so that this public page never
 * loads the Markdown code.
 */
export function stripMarkdown(text: string): string {
  return (
    text
      // links and pictures: the words, then the address
      .replace(/!?\[([^\]]*)\]\(\s*<?([^)\s>]*)>?(?:\s+"[^"]*")?\s*\)/g, (_all, words: string, address: string) =>
        !address || words === address ? words : words ? `${words} (${address})` : address
      )
      .replace(/<((?:https?:\/\/|mailto:)[^>\s]+)>/g, '$1')
      .split('\n')
      .map((line) =>
        line
          .replace(/^\s{0,3}#{1,6}\s+/, '')
          .replace(/\s+#+\s*$/, '')
          .replace(/^\s{0,3}>\s?/, '')
          .replace(/^(\s*)(?:[-*+]|\d{1,3}[.)])\s+(?=\S)/, '$1')
      )
      .join('\n')
      // lines that were only a rule or an underline
      .replace(/^\s*(?:-{3,}|\*{3,}|_{3,}|={3,})\s*$/gm, '')
      .replace(/(\*\*|__|~~)(?=\S)([\s\S]*?\S)\1/g, '$2')
      .replace(/(^|[^\w*])\*(?=[^\s*])([^*\n]*[^\s*])\*(?![\w*])/g, '$1$2')
      // underscores inside a word (and so inside an address) are not italics
      .replace(/(^|[^\w/])_(?=[^\s_])([^_\n]*[^\s_])_(?![\w/])/g, '$1$2')
      .replace(/`([^`\n]*)`/g, '$1')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  )
}

/** The preview sends at most 500 characters of the message (trimmed, so a cut one can arrive one short). */
const CUT_AT = 499

export function invitationMessage(raw: string | null | undefined): string {
  const plain = stripMarkdown(raw ?? '')
  if (!plain) return ''
  return (raw ?? '').length >= CUT_AT ? `${plain.replace(/[\s.,;:…]+$/, '')}…` : plain
}
