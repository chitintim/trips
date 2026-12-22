#!/usr/bin/env node
// Design check: finds what the design system does not allow. Exits 0 with a list; --strict exits 1 if anything is found.
//
//   node scripts/check-design.mjs [--strict] [--summary] [file or folder ...]      (default: src)
//
// Silence one line that is right as written with a trailing comment that says why:  // design-ok: <reason>   (in JSX: {/* design-ok: <reason> */} on the line above)
// A file whose filled buttons are never on screen together says so once:  // one-primary: <reason>
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const PALETTE = 'accent|neutral|success|warn|warning|danger|error|info|primary|secondary|gray|slate|zinc|stone|red|green|blue|amber|yellow|orange|emerald|sky|indigo|purple|violet|pink|rose|teal|cyan|lime|white|black'
const UTIL = 'bg|text|border(?:-[trblxy])?|ring|from|to|via|fill|stroke|divide|outline|decoration|shadow|accent'
const OLD_TOKENS = 'text-on-accent|surface-accent-soft|text-on-soft|text-accent|text-accent-on-soft|text-warn-on-soft|text-danger-on-soft|text-success-on-soft|border-accent-soft|border-warn-soft|border-danger-soft|border-success-soft|surface-card|surface-hover|text-tertiary|color-[a-z]+-\\d+'

/** [name, pattern, what to do] */
export const RULES = [
  ['size', /(?<![\w-])(?:[a-z-]+:)*text-(?:xs|sm|base|lg|xl|[2-9]xl)(?![\w-])/g, 'text-title / heading / body / meta / label'],
  ['size', /(?<![\w-])text-\[(?!var|color)[\d.]+(?:px|rem|em)\]/g, 'text-title / heading / body / meta / label'],
  ['palette', new RegExp(`(?<![\\w-])(?:[a-z-]+:)*(?:${UTIL})-(?:${PALETTE})(?:-\\d+)?(?:/\\d+)?(?![\\w-])`, 'g'), 'a token: bg-[var(--action)], text-[var(--text-danger)], ...'],
  ['old-token', new RegExp(`--(?:${OLD_TOKENS})(?![\\w-])`, 'g'), 'see the mapping table in the build brief'],
  ['dark', /(?<![\w-])dark:[\w-]+/g, 'nothing: the tokens change by themselves in dark mode'],
  ['hex', /#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3}(?:[0-9a-fA-F]{2})?)?(?![\w-])/g, 'a token'],
  ['radius', /(?<![\w-])rounded(?:-(?:sm|md|lg|xl|2xl|3xl|\[[^\]]+\]))?(?![\w-])/g, 'rounded-badge / control / card / sheet / full'],
  ['capitals', /(?<![\w-])(?:uppercase|tracking-wide(?:r|st)?)(?![\w-])/g, 'sentence case, normal letter spacing'],
  ['weight', /(?<![\w-])font-(?:thin|extralight|light|extrabold|black)(?![\w-])/g, 'font-medium / semibold / bold'],
  ['cut', /(?<![\w-])(?:truncate(?=[\s"'`])|line-clamp-\d+)(?![\w-])/g, 'break-words: nothing is cut with "…"'],
  ['see-through', /(?<![\w-])backdrop-blur[\w[\]-]*/g, 'solid bars'],
  ['depth', /(?<![\w-])shadow-(?:xs|sm|md|lg|xl|2xl)(?![\w-])/g, 'nothing on cards; shadow-float on sheets and messages'],
  ['spacing', /(?<![\w-])-?(?:p|px|py|pt|pr|pb|pl|m|mx|my|mt|mr|mb|ml|gap|gap-x|gap-y|space-x|space-y)-(?:0\.5|1\.5|2\.5|3\.5|5|7|9|10|11|14)(?![\w.-])/g, 'steps 1, 2, 3, 4, 6, 8 (4, 8, 12, 16, 24, 32px)'],
  ['emoji', /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{2300}-\u{23FF}\u{2139}\u{25A0}-\u{25FF}\u{22EF}\u{FF0B}]/gu, '<Icon name="...">, or just the words'],
  ['arrow', /[→←↗]/gu, 'the chevron of a Row, or just the words'],
]

/** Files that hold people's own emoji and avatar colours, or drawings: exempt from the named rules. */
const EXEMPT = {
  'src/types/index.ts': ['emoji', 'hex'],
  // shared word for word with the reminder emails; the app takes the emoji and the arrow off where a title is shown
  'src/lib/todos/copy.ts': ['emoji', 'arrow'],
  // a validation message for developers, mirrored into the functions
  'src/shared/contracts/common.ts': ['capitals'],
  // a data field nothing draws
  'src/features/plan/lib/planList.ts': ['emoji'],
  // console messages only
  'src/lib/currency.ts': ['arrow'],
  'src/lib/receiptUpload.ts': ['arrow'],
  'src/components/ui/Avatar/': ['hex', 'emoji'],
  'src/components/ui/illustrations/': ['hex'],
  'src/components/AvatarBuilder.tsx': ['emoji', 'hex'],
  'src/features/places/lib/mapMarkers.ts': ['hex'],
  // the owner's own uncommitted work: not in use after the redesign, see the build brief, package D8
  'src/features/expenses/expenses-tab/ExpenseCard.tsx': '*',
}

/** Problems in one file's text. Exported for the unit test. */
export function checkText(text, file = 'x.tsx') {
  const exempt = Object.entries(EXEMPT).filter(([k]) => file.startsWith(k)).flatMap(([, v]) => v)
  if (exempt.includes('*')) return []
  const out = []
  const lines = text.split('\n')
  let inBlock = false
  let primaries = []
  lines.forEach((raw, i) => {
    const t = raw.trim()
    if (inBlock) { if (t.includes('*/')) inBlock = false; return }
    if (/^(\/\*|\{\/\*)/.test(t)) { if (!t.includes('*/')) inBlock = true; return }
    if (t.startsWith('//') || /design-ok:/.test(raw) || /design-ok:/.test(lines[i - 1] ?? '')) return
    const line = raw.replace(/\s\/\/\s.*$/, '')
    if (/^\s*(import|export \* from)\b/.test(line)) return
    for (const [rule, re, use] of RULES) {
      if (exempt.includes(rule)) continue
      for (const m of line.matchAll(re)) {
        if (rule === 'hex' && !/['"`(\s:[]$/.test(line.slice(0, m.index))) continue
        if (['size', 'palette', 'radius', 'capitals', 'weight', 'cut', 'depth', 'spacing'].includes(rule) && !/['"`]/.test(line) && !/^[\s\w:[\]()./-]+$/.test(line)) continue
        out.push({ line: i + 1, rule, found: m[0], use })
      }
    }
  })
  // A <Button> with no variant is filled. JSX tags span lines, so look at the whole text.
  if (file.endsWith('.tsx') && !/one-primary:/.test(text)) {
    for (const m of text.matchAll(/<Button\b((?:[^>"'{}=]|=(?!>)|"[^"]*"|'[^']*'|\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\})*)>/g)) {
      const v = m[1].match(/\bvariant=(?:"([\w-]+)"|\{([^}]*)\})/)
      if (!v || v[1] === 'primary') primaries.push(text.slice(0, m.index).split('\n').length)
    }
    if (primaries.length > 1) out.push({ line: primaries[1], rule: 'one-primary', found: `${primaries.length} filled buttons (lines ${primaries.join(', ')})`, use: 'one per screen; if they never show together, add // one-primary: <reason>' })
  }
  return out
}

function* walk(p) {
  if (fs.statSync(p).isFile()) { yield p; return }
  for (const e of fs.readdirSync(p, { withFileTypes: true })) {
    const f = path.join(p, e.name)
    if (e.isDirectory()) yield* walk(f)
    else if (/\.tsx?$/.test(e.name) && !/\.test\.|\.d\.ts$|database\.types/.test(e.name)) yield f
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  const args = process.argv.slice(2)
  const targets = args.filter((a) => !a.startsWith('--'))
  const hits = []
  for (const t of targets.length ? targets : ['src']) for (const f of walk(path.resolve(root, t))) {
    const rel = path.relative(root, f)
    for (const h of checkText(fs.readFileSync(f, 'utf8'), rel)) hits.push({ file: rel, ...h })
  }
  if (args.includes('--summary')) {
    const by = new Map()
    for (const h of hits) by.set(h.rule, (by.get(h.rule) ?? 0) + 1)
    for (const [k, v] of [...by].sort((a, b) => b[1] - a[1])) console.log(`${String(v).padStart(5)}  ${k}`)
  } else for (const h of hits) console.log(`${h.file}:${h.line}  [${h.rule}] ${h.found}  ->  ${h.use}`)
  console.log(`check-design: ${hits.length} problem(s)`)
  process.exit(args.includes('--strict') && hits.length ? 1 : 0)
}
