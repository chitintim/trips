#!/usr/bin/env node
// Design check: finds what the design system does not allow. Exits 0 with a list; --strict exits 1 if anything is found.
//
//   node scripts/check-design.mjs [--strict] [--next] [--summary] [file or folder ...]      (default: src)
//
// --next turns on the rules of round 3's last builds (review 142), which the screens are still being brought to: without it nothing changes.
//
// Silence one line that is right as written with a trailing comment that says why:  // design-ok: <reason>   (in JSX: {/* design-ok: <reason> */} on the line above)
// A file whose filled buttons are never on screen together says so once:  // one-primary: <reason>
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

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

/** [name, pattern, what to do], only with --next. The rules that need the shape of the JSX are in nextJsx below. */
export const NEXT_RULES = [
  ['faded', /(?<![\w-])(?:(?:disabled|aria-disabled|group-disabled|peer-disabled):)?opacity-(?:40|50)(?![\w-])/g, 'the blocked look (components/ui/blocked.ts), never faded'],
  // A screen shows an error only when there is no data to show: loadView (lib/queries) decides it, nothing else reads the flag.
  ['is-error', /(?<![\w.-])isError(?![\w-])|\.isError(?![\w-])/g, 'loadView() from lib/queries/loadView'],
  ['small-dot', /(?<![\w-])(?:h|w|size)-(?:1|2|1\.5|2\.5)(?![\w.-])[^"'`]*bg-\[var\(--(?:text-)?(?:danger|warn)\)\]|bg-\[var\(--(?:text-)?(?:danger|warn)\)\][^"'`]*(?<![\w-])(?:h|w|size)-(?:1|2|1\.5|2\.5)(?![\w.-])/g, 'words or an icon: a dot says something is wrong without saying what'],
]

/** Exempt from a --next rule. */
const NEXT_EXEMPT = {
  'src/components/ui/Avatar': ['faded'],
  'src/components/Avatar': ['faded'],
  'src/components/ui/CheckRow/': ['raw-check'],
  'src/lib/queries/': ['is-error'],
}

const TIGHT = /(?<![\w-])(?:space-y-1|gap-1|gap-y-1|py-1)(?![\w.-])/
const TAPPABLE = new Set(['Button', 'IconButton', 'Chip', 'Input', 'Select', 'label', 'a', 'button'])

/** The rules that depend on which element holds which. Read with the TypeScript parser, so that text in braces and comments cannot mislead. */
function nextJsx(text, file) {
  const out = []
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const lineOf = (node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
  const nameOf = (el) => (ts.isJsxElement(el) ? el.openingElement : el).tagName.getText(source)
  const attribute = (opening, name) => opening.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText(source) === name)
  const drawsSheet = /<Modal[\s/>]/.test(text)
  // The elements a JSX child can turn into: itself, or what a condition or a list draws in its place.
  const drawn = (node) => {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) return [node]
    if (ts.isJsxFragment(node)) return node.children.flatMap(drawn)
    const found = []
    const visit = (n) => {
      if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isJsxFragment(n)) found.push(...drawn(n))
      else ts.forEachChild(n, visit)
    }
    ts.forEachChild(node, visit)
    return found
  }
  const visit = (node, inMeta) => {
    let meta = inMeta
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const opening = ts.isJsxElement(node) ? node.openingElement : node
      const tag = opening.tagName.getText(source)
      if (tag === 'MetaText') meta = true
      const type = attribute(opening, 'type')?.initializer?.getText(source)
      if (tag === 'input' && /^["'](checkbox|radio)["']$/.test(type ?? '')) out.push({ line: lineOf(opening), rule: 'raw-check', found: `<input type=${type}>`, use: 'CheckRow (CheckGroup around two or more)' })
      const classes = attribute(opening, 'className')?.initializer?.getText(source) ?? ''
      const tight = classes.match(TIGHT)
      if (tight && ts.isJsxElement(node)) {
        const child = node.children.flatMap(drawn).find((c) => TAPPABLE.has(nameOf(c)))
        if (child) out.push({ line: lineOf(opening), rule: 'tight', found: `${tight[0]} around <${nameOf(child)}>`, use: '8px between two targets (gap-2), 12px between stacked buttons (ButtonStack)' })
      }
      if (drawsSheet && /(?<![\w-])-mx-4(?![\w.-])/.test(classes)) out.push({ line: lineOf(opening), rule: 'sheet-edge', found: '-mx-4', use: '-mx-[16px]: a sheet edge does not grow with the text' })
    }
    if (ts.isJsxText(node) && !meta && node.text.includes(' · ')) out.push({ line: lineOf(node), rule: 'dot', found: node.text.trim().slice(0, 40), use: '<MetaText>: no line starts or ends with a dot' })
    ts.forEachChild(node, (child) => visit(child, meta))
  }
  visit(source, false)
  return out
}

/** Problems in one file's text. Exported for the unit test. */
export function checkText(text, file = 'x.tsx', { next = false } = {}) {
  const exempt = Object.entries(EXEMPT).filter(([k]) => file.startsWith(k)).flatMap(([, v]) => v)
  if (exempt.includes('*')) return []
  const nextExempt = Object.entries(NEXT_EXEMPT).filter(([k]) => file.startsWith(k)).flatMap(([, v]) => v)
  const rules = next ? [...RULES, ...NEXT_RULES.filter(([name]) => !nextExempt.includes(name))] : RULES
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
    for (const [rule, re, use] of rules) {
      if (exempt.includes(rule)) continue
      for (const m of line.matchAll(re)) {
        if (rule === 'hex' && !/['"`(\s:[]$/.test(line.slice(0, m.index))) continue
        if (['size', 'palette', 'radius', 'capitals', 'weight', 'cut', 'depth', 'spacing'].includes(rule) && !/['"`]/.test(line) && !/^[\s\w:[\]()./-]+$/.test(line)) continue
        out.push({ line: i + 1, rule, found: m[0], use })
      }
    }
  })
  if (next) {
    const silenced = (line) => /design-ok:/.test(lines[line - 1] ?? '') || /design-ok:/.test(lines[line - 2] ?? '')
    out.push(...nextJsx(text, file).filter((h) => !silenced(h.line) && !nextExempt.includes(h.rule) && !exempt.includes(h.rule)))
  }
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
    for (const h of checkText(fs.readFileSync(f, 'utf8'), rel, { next: args.includes('--next') })) hits.push({ file: rel, ...h })
  }
  if (args.includes('--summary')) {
    const by = new Map()
    for (const h of hits) by.set(h.rule, (by.get(h.rule) ?? 0) + 1)
    for (const [k, v] of [...by].sort((a, b) => b[1] - a[1])) console.log(`${String(v).padStart(5)}  ${k}`)
  } else for (const h of hits) console.log(`${h.file}:${h.line}  [${h.rule}] ${h.found}  ->  ${h.use}`)
  console.log(`check-design: ${hits.length} problem(s)`)
  process.exit(args.includes('--strict') && hits.length ? 1 : 0)
}
