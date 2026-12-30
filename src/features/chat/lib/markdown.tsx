import type { ReactNode } from 'react'
import ReactMarkdown, { type Components, type Options } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkBreaks from 'remark-breaks'
import { safeHref } from './safeHref'

const ALLOWED = ['p', 'strong', 'em', 'del', 'ul', 'ol', 'li', 'a', 'br', 'code', 'blockquote']

/**
 * Drops a paragraph that repeats an earlier one word for word (a reply the model or a retry wrote twice).
 * Short blocks ("Yes", list items) are never touched.
 */
export function collapseRepeatedBlocks(text: string): string {
  const seen = new Set<string>()
  const blocks = text.split(/\n{2,}/)
  const kept = blocks.filter((b) => {
    const key = b.replace(/\s+/g, ' ').trim().toLowerCase()
    if (key.length < 20) return true
    // Lists and amounts legitimately repeat (two expenses with the same title and price): only plain prose is collapsed.
    if (/^\s*([-*•]|\d+[.)])\s/m.test(b) || /\d/.test(key) && /[£$€¥]|\b(gbp|usd|eur|jpy|hkd|aud|cad|chf|thb)\b/.test(key)) return true
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  return kept.length === blocks.length ? text : kept.join('\n\n')
}

/**
 * Tables are not rendered (only the elements above are), and unwrapped their cells run together into one line. Each row of a
 * pipe table becomes a line of its own instead, "Cell · Cell", with the heading row in bold.
 */
function flattenTables(text: string): string {
  const lines = text.split('\n')
  const divider = (l: string | undefined) => !!l && l.includes('|') && l.includes('-') && /^[\s|:-]+$/.test(l)
  const cells = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()).filter(Boolean)
  const out: string[] = []
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].includes('|') || !divider(lines[i + 1])) {
      out.push(lines[i])
      continue
    }
    out.push('', `- **${cells(lines[i]).join(' · ')}**`)
    for (i += 2; i < lines.length && lines[i].includes('|'); i++) out.push(`- ${cells(lines[i]).join(' · ')}`)
    out.push('')
    i--
  }
  return out.join('\n')
}

// Made once. A component written in the render is a new kind of element each time, so React would take every paragraph and link away and put new ones in,
// on every redraw and on every piece of a reply that is still arriving: the focus left a link, and a selection or a tap could be lost.
const PLUGINS: Options['remarkPlugins'] = [remarkGfm, remarkBreaks]
const safeUrl = (url: string) => (safeHref(url) ? url : '')
const COMPONENTS: Components = {
  p: ({ children: c }) => <p className="leading-relaxed">{c}</p>,
  a: ({ href, children: c }) => {
    const safe = safeHref(href)
    if (!safe) return <span>{c}</span>
    return safe.kind === 'external' ? (
      <a href={safe.href} target="_blank" rel="noopener noreferrer nofollow" className="text-[var(--text-action)] underline underline-offset-2 break-all">
        {c}
      </a>
    ) : (
      <a href={safe.href} className="text-[var(--text-action)] underline underline-offset-2">
        {c}
      </a>
    )
  },
  ul: ({ children: c }) => <ul className="list-disc space-y-1 pl-6">{c}</ul>,
  ol: ({ children: c }) => <ol className="list-decimal space-y-1 pl-6">{c}</ol>,
  li: ({ children: c }) => <li className="leading-relaxed">{c}</li>,
  strong: ({ children: c }) => <strong className="font-semibold">{c}</strong>,
  code: ({ children: c }) => <code className="rounded-badge bg-[var(--surface-sunken)] px-1 font-mono text-meta">{c}</code>,
  blockquote: ({ children: c }) => <blockquote className="border-l-2 border-[var(--border-default)] pl-3 italic text-[var(--text-muted)]">{c}</blockquote>,
}

/** Never let react-markdown turn anything into an <img>, <script> or raw HTML: only the elements above are rendered. */
export function ChatMarkdown({ children, className = '' }: { children: string; className?: string }): ReactNode {
  return (
    <div className={`min-w-0 max-w-full break-words space-y-2 ${className}`.trim()}>
      <ReactMarkdown remarkPlugins={PLUGINS} skipHtml allowedElements={ALLOWED} unwrapDisallowed urlTransform={safeUrl} components={COMPONENTS}>
        {flattenTables(collapseRepeatedBlocks(children))}
      </ReactMarkdown>
    </div>
  )
}
