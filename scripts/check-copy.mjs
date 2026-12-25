#!/usr/bin/env node
// Wording check: finds words in strings people read that docs/GLOSSARY.md retires. Exits 0 with warnings; --strict (CI, `npm run lint:ci`) exits 1.
//
//   node scripts/check-copy.mjs [--strict] [--summary] [dir ...]      (default: src)
//
// It is a heuristic, not a parser: it looks at quoted strings and JSX text. It skips comments, imports, test files, and strings that are a single lower-case
// token (enum values, keys, class names, routes). Silence a line that is right as written with a trailing comment:  // copy-ok
// Keep the RULES below in step with the tables in docs/GLOSSARY.md.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const strict = args.includes('--strict')
const summary = args.includes('--summary')
const dirs = args.filter(a => !a.startsWith('--'))
if (!dirs.length) dirs.push('src')

// [pattern, use instead, glossary section]
export const RULES = [
  [/\borganizers?\b/i, 'organiser (British spelling)', 'People and roles'],
  [/\bparticipants?\b/i, 'person / people', 'People and roles'],
  [/\bpolls?\b/i, 'question', 'Questions, answers, options'],
  [/\bvot(e|es|ed|ing)\b/i, 'answer', 'Questions, answers, options'],
  [/\bproposals?\b/i, 'suggested change (assistant) or suggestion', 'Questions, answers, options'],
  [/\bitemi(ze|zed|zing)\b/i, 'itemise / itemised', 'Money'],
  [/\borganize\b|\breorgani[sz]e\b/i, 'Organise with AI', 'The assistant'],
  [/\bcould not\b/i, "Couldn't X. Try again.", 'Style rules'],
  [/\bfailed to\b/i, "Couldn't X. Try again.", 'Style rules'],
  [/\bunexpected error\b|\bsomething went wrong\b|\bmalformed\b/i, "Couldn't X. Try again.", 'Style rules'],
  [/\btravel details\b/i, 'Your travel', 'People and roles'],
  [/\btrip assistant\b|\bask ai\b/i, 'Assistant / Ask', 'The assistant'],
  [/\bauto-?chase\b|\bchase\b|\bnudges?\b/i, 'reminder', 'Things to do'],
  [/\borganiser console\b|\borganizer console\b|\bconsole\b/i, 'Organiser tools', 'Things to do'],
  [/\bitinerary\b|\btimeline\b/i, 'plan', 'Plan and trip'],
  [/Tim's Trip Planner|\bTrip Planner\b/, 'Trips (emails only keep the long name)', 'App'],
  [/\breset confirmations\b/i, 'Reset replies', 'Today, adding and the menu'],
  [/\bretrospective\b/i, 'Recap', 'Plan and trip'],
  [/\bsettlement\b/i, 'Settle up / payment', 'Money'],
  [/\blog ?out\b|\bsign(ed)? off\b|\blogout\b/i, 'Sign out', 'Today, adding and the menu'],
  [/\btrack(ed|ing)? (a )?bookings?\b|\bbooking tracked\b/i, 'Add a booking / Booking details', 'Plan and trip'],
  [/\breply tracking\b|\bconfirmation tracking\b|\btracking replies\b/i, 'Replies and places / ask people if they are coming', 'Today, adding and the menu'],
  [/\bfinali[sz]e[sd]? balances\b/i, 'Freeze balances', 'Money'],
  [/\b(latest|all) announcements\b|\blatest announcement\b/i, 'Latest note / All notes', 'Plan and trip'],
]
/** Words round 3 retired (review 141, 9.3). The owner's own uncommitted work is exempt from these. */
export const LATE_RULES = [
  [/\boverdue\b/i, 'Was due 5 Jan', 'Things to do'],
  [/\bdays? late\b/i, 'Was due 5 Jan', 'Things to do'],
  [/\bdeadline passed\b/i, 'Was due 5 Jan', 'Things to do'],
  [/\bcarr(y|ied) ?over|\bcarryover/i, 'from {trip} / now on {trip}', 'Money'],
  [/\bsuperlatives\b/i, 'name the thing itself', 'Plan and trip'],
  [/\bclaim(s|ed|ing)?\b/i, 'pick / picked', 'Money'],
  [/\bduplicate payments?\b/i, 'two payments that look the same', 'Money'],
  [/\btransfers?\b/i, 'payment / who pays whom', 'Money'],
  [/\bspots?\b/i, 'place', 'Things to do'],
]
const OWNERS_FILES = ['src/features/expenses/expenses-tab/ExpenseCard.tsx']

// Title Case on two or more words in a button or heading, e.g. "Save Changes", "Add Participant" (known offenders only, to stay quiet).
const TITLE_CASE = /\b(Save Changes|Add Participant|Select User|Add Option|Add Expense|Add Person)\b/

function* walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) { if (!['node_modules', 'dist', '__snapshots__'].includes(e.name)) yield* walk(p) }
    else if (/\.(tsx?|jsx?)$/.test(e.name) && !/\.(test|spec)\.|\.d\.ts$|database\.types/.test(e.name)) yield p
  }
}

function stringsOnLine(line) {
  const out = []
  for (const m of line.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)) out.push(m[1] ?? m[2] ?? m[3] ?? '')
  const jsx = line.match(/>([^<>{}]*[A-Za-z][^<>{}]*)</g) // text between tags
  if (jsx) for (const j of jsx) out.push(j.slice(1, -1))
  const jsxStart = line.match(/^\s*([A-Z][^<>{}=;]*[a-z.!?])\s*$/) // a bare line of JSX text
  if (jsxStart && !/^\s*(import|export|const|let|return|type|interface)\b/.test(line)) out.push(jsxStart[1])
  return out
}

// A caught error's `message` is the database's or a library's words, or a server's one-word answer (wording review 164, M15). It must not reach a
// toast, a banner or the page: say it with friendlyMessage(err). Where the message is a sentence this app wrote, say so on the line:
// // raw-error-ok: <why>
const CAUGHT = /^(e|ex|err|error|caught|\w+Err|\w+Error)$/
const SHOWS = /^(showToast|toast|set\w*(Error|Notice|Message|Failure|Refusal|Reason|Problem))$/
const HANDLES = /^(friendly\w*|looksTechnical|writtenForPeople|plainOrFriendly|test|includes|match|reportError)$/

function caughtMessage(n) {
  if (!ts.isPropertyAccessExpression(n) || n.name.text !== 'message') return false
  let b = n.expression
  while (ts.isParenthesizedExpression(b) || ts.isAsExpression(b) || ts.isNonNullExpression(b)) b = b.expression
  if (ts.isIdentifier(b)) return CAUGHT.test(b.text)
  return ts.isPropertyAccessExpression(b) && b.name.text === 'error' // query.error.message
}

/** Where a value ends up: true = on screen, a string = kept in that variable, false = only looked at. */
function destination(node) {
  for (let n = node; n.parent; n = n.parent) {
    const p = n.parent
    if (ts.isBinaryExpression(p) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken].includes(p.operatorToken.kind)) return false
    if ((ts.isConditionalExpression(p) && p.condition === n) || (ts.isIfStatement(p) && p.expression === n) || ts.isNewExpression(p)) return false
    if (ts.isCallExpression(p) && p.arguments.includes(n)) {
      const callee = ts.isPropertyAccessExpression(p.expression) ? p.expression.name.text : ts.isIdentifier(p.expression) ? p.expression.text : ''
      if (SHOWS.test(callee)) return true
      if (HANDLES.test(callee) || (ts.isPropertyAccessExpression(p.expression) && p.expression.expression.getText() === 'console')) return false
    }
    if (ts.isJsxExpression(p)) return true
    if (ts.isVariableDeclaration(p) && p.initializer === n) return ts.isIdentifier(p.name) ? p.name.text : false
  }
  return false
}

function rawErrorHits(file, text) {
  const out = []
  const lines = text.split('\n')
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  /** Is a variable of this name, declared here, later put on screen in the same function? */
  const laterShown = (from, name) => {
    let scope = from
    while (scope.parent && !ts.isFunctionLike(scope)) scope = scope.parent
    let found = false
    const look = (n) => {
      if (!found && ts.isIdentifier(n) && n.text === name && !(n.parent && ts.isVariableDeclaration(n.parent) && n.parent.name === n) && destination(n) === true) found = true
      if (!found) ts.forEachChild(n, look)
    }
    look(scope)
    return found
  }
  const visit = (n) => {
    if (caughtMessage(n)) {
      const to = destination(n)
      if (to === true || (typeof to === 'string' && laterShown(n, to))) {
        const i = source.getLineAndCharacterOfPosition(n.getStart()).line
        if (!/raw-error-ok:\s*\S/.test(lines[i])) out.push({ line: i + 1, text: lines[i].trim().slice(0, 90) })
      }
    }
    ts.forEachChild(n, visit)
  }
  visit(source)
  return out
}

const hits = []
for (const d of dirs) {
  const base = path.resolve(root, d)
  if (!fs.existsSync(base)) { console.error(`no such folder: ${d}`); process.exit(2) }
  for (const file of walk(base)) {
    const text = fs.readFileSync(file, 'utf8')
    for (const h of rawErrorHits(file, text)) hits.push({ file: path.relative(root, file), ...h, use: 'friendlyMessage(err), never a caught message', section: 'Style rules' })
    const lines = text.split('\n')
    let inBlock = false
    lines.forEach((raw, i) => {
      const line = raw
      if (inBlock) { if (line.includes('*/')) inBlock = false; return }
      const t = line.trim()
      if (t.startsWith('/*')) { if (!t.includes('*/')) inBlock = true; return }
      if (t.startsWith('//') || t.startsWith('*') || /^(import|export \* from|export \{)/.test(t) || /copy-ok/.test(line)) return
      const code = line.replace(/\s\/\/[^'"`]*$/, '') // trailing comment
      if (/^\s*console\.\w+\(/.test(line)) return // developer log, never shown
      for (const raw of stringsOnLine(code)) {
        const s = raw.replace(/\$?\{[^}]*\}?/g, '…') // names inside ${…} and {…} are code, not words
        if (/^(…|[a-z])[^\s]*[-_:/][^\s]*$/.test(s)) continue // a key, id, channel name or URL
        if (/^\s*[(,]\s*\w+(:| &&)/.test(s)) continue // code that looked like JSX text
        if (!/[A-Za-z]/.test(s) || (/^[a-z0-9_:./#-]+$/.test(s))) continue // a single lower-case token: a key, enum value, class or route
        if (/^[\w-]+\s*(\|\s*[\w-]+\s*)*$/.test(s) && !/[A-Z]/.test(s.slice(1)) && !/\s/.test(s)) continue
        // The late words are matched in what people read: not in a name in camelCase, a pattern, an import path or code that looked like text.
        const read = !/^[a-z]+[A-Z]\w*$/.test(s) && !/\\\/|\|\||=>/.test(s) && !/^\.\.?\//.test(s)
        const late = read && !OWNERS_FILES.includes(path.relative(root, file))
        const rules = late ? [...RULES, ...LATE_RULES] : RULES
        for (const [re, use, section] of rules) if (re.test(s)) hits.push({ file: path.relative(root, file), line: i + 1, text: s.trim().slice(0, 90), use, section })
        if (TITLE_CASE.test(s)) hits.push({ file: path.relative(root, file), line: i + 1, text: s.trim().slice(0, 90), use: 'sentence case', section: 'Style rules' })
      }
    })
  }
}

// The two names of the product (GLOSSARY: App): the app is "Trips", email is sent as "Tim's Trip Planner". Checked on every run, whatever the folders.
const PINNED_NAMES = [
  ['supabase/functions/_shared/emailTemplate.ts', /export const BRAND_NAME = "Tim's Trip Planner"/, "email sender BRAND_NAME must be \"Tim's Trip Planner\""],
  ['public/manifest.webmanifest', /"short_name":\s*"Trips"/, 'the installed app short_name must be "Trips"'],
  ['public/manifest.webmanifest', /"name":\s*"Trips"/, 'the installed app name must be "Trips"'],
]
for (const [file, re, why] of PINNED_NAMES) {
  if (!re.test(fs.readFileSync(path.join(root, file), 'utf8'))) hits.push({ file, line: 1, text: why, use: 'the pinned name', section: 'App' })
}

if (summary) {
  const by = new Map()
  for (const h of hits) by.set(h.use, (by.get(h.use) ?? 0) + 1)
  for (const [k, v] of [...by].sort((a, b) => b[1] - a[1])) console.log(`${String(v).padStart(5)}  ${k}`)
} else {
  for (const h of hits) console.log(`${h.file}:${h.line}  "${h.text}"  ->  use: ${h.use}  (GLOSSARY: ${h.section})`)
}
console.log(`\ncheck-copy: ${hits.length} wording warning(s) in ${dirs.join(', ')}${strict ? '' : ' (warn only)'}. See docs/GLOSSARY.md.`)
process.exit(strict && hits.length ? 1 : 0)
