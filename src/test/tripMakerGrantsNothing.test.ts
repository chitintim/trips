// Review 182: having made a trip grants no power on it and no sight of it. The database's half is swept in supabase/tests/pglite/creator_rule.mjs;
// this is the screens' and functions' half. Two checks:
//   * names: `isTripCreator` / `tripCreatedBy` used, only where it is listed here;
//   * the column itself, read from the syntax tree with its types, so that no spelling gets past (another variable name, destructuring, an alias, `?.`,
//     `['created_by']`, `.includes`, a query filter). Which table a `created_by` belongs to is asked of the type checker: another table's is left alone.
//       - a TRIP's creator column: every read is listed;
//       - a `created_by` whose table the types cannot tell (a hand-written row type, `any`): every comparison of it is listed, with whose it is.
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

/** File -> why it may. Deleting a trip is the one place: there being its maker NARROWS what an organiser may do. */
const ALLOWED: Record<string, string> = {
  'src/hooks/useTripPermissions.ts': 'works out isTripCreator for the delete menu; it is no part of canManageTrip',
  'src/pages/TripDetail.tsx': 'the delete entry of the trip menu (maker AND organiser)',
}
const COMPARES = /(trip\??\.created_by|tripCreatedBy)\s*[!=]==|[!=]==\s*[\w?.]*(trip\??\.created_by|tripCreatedBy)|\bisTripCreator\b|organiserIds\.add\([^)]*created_by|trip\??\.created_by\]/

/** "file: expression" -> [how many times, why]. A trip's column: the reads. A column of unknown table: the comparisons. */
const COLUMN: Record<string, [number, string]> = {
  'src/hooks/useTripPermissions.ts: trip?.created_by': [1, 'a TRIP: works out isTripCreator, for the delete menu'],
  'src/pages/TripDetail.tsx: trip.created_by': [1, 'a TRIP: the delete entry of the trip menu (maker AND organiser)'],
  'src/features/account/lib/myData.ts: a.created_by': [1, 'a to-do: the person\'s own data export'],
  'src/features/account/lib/myData.ts: c.created_by': [1, 'a thing to bring: the same export'],
  'src/features/chat/actions/editTodo.ts: row.created_by': [1, 'a to-do'],
  'src/features/chat/lib/ownProposals.ts: p.created_by': [1, 'an assistant proposal'],
  'src/features/expenses/claims/ClaimMatrix.tsx: row.created_by': [1, 'a receipt claim'],
  'src/features/expenses/claims/ClaimPage.tsx: c.created_by': [1, 'a receipt claim'],
  'src/features/expenses/claims/ClaimPage.tsx: myShared[0].created_by': [1, 'a receipt claim'],
  'src/lib/todos/computeTodos.ts: c.created_by': [2, 'a receipt claim'],
  'supabase/functions/_shared/receiptNoticeCore.ts: c.created_by': [1, 'a receipt claim'],
  'supabase/functions/_shared/receiptNoticeCore.ts: mine.created_by': [1, 'a receipt claim'],
  'supabase/functions/_shared/receiptNoticeSend.ts: c.created_by': [1, 'a receipt claim'],
  'supabase/functions/_shared/todos/computeTodos.ts: c.created_by': [2, 'a receipt claim (the edge copy)'],
  'supabase/functions/auto-chase/collectChase.ts: c.created_by': [1, 'a receipt claim'],
  'supabase/functions/trip-chat/tools/propose/editTodo.ts: row.created_by': [4, 'a to-do'],
}

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? (e.name === 'test' ? [] : sources(join(dir, e.name))) : /\.tsx?$/.test(e.name) && !/\.(test|pw|spec|testkit)\.|\.d\.ts$|^testing\.ts$/.test(e.name) ? [join(dir, e.name)] : [])

const ROOT = resolve('.')
const OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, jsx: ts.JsxEmit.ReactJSX,
  strict: true, noEmit: true, skipLibCheck: true, allowImportingTsExtensions: true, types: [], lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
}
const EQUALS = new Set([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken])

/** Every listed-worthy use of a `created_by` in `files` (`planted`: made-up sources by path, for showing that the guard can see). */
function creatorUses(files: string[], planted: Record<string, string> = {}): Record<string, number> {
  const made = new Map(Object.entries(planted).map(([name, text]) => [resolve(name), text]))
  const host = ts.createCompilerHost(OPTIONS)
  const fileExists = host.fileExists.bind(host)
  const readFile = host.readFile.bind(host)
  host.fileExists = (f) => made.has(resolve(f)) || fileExists(f)
  host.readFile = (f) => made.get(resolve(f)) ?? readFile(f)
  const program = ts.createProgram([...files.map((f) => resolve(f)), ...made.keys()], OPTIONS, host)
  const checker = program.getTypeChecker()
  const found: Record<string, number> = {}

  /** The table of the generated types a property is declared in, or null when it is declared elsewhere. */
  const tableOf = (d: ts.Declaration): string | null => {
    if (!d.getSourceFile().fileName.endsWith('database.types.ts')) return null
    for (let n: ts.Node = d; n.parent; n = n.parent) {
      if (ts.isPropertySignature(n) && ['Row', 'Insert', 'Update'].includes(n.name.getText())) {
        const table = n.parent.parent
        return ts.isPropertySignature(table) ? table.name.getText() : null
      }
    }
    return null
  }
  /** Whose column: a trip's, another table's, or not to be told from the types. */
  const owner = (type: ts.Type, spelled: string): 'trip' | 'other' | 'unknown' => {
    const declarations = checker.getNonNullableType(type).getProperty('created_by')?.declarations ?? []
    const tables = declarations.map(tableOf)
    if (tables.includes('trips')) return 'trip'
    if (tables.length && tables.every((t) => t !== null)) return 'other'
    return /trips?\b|Trip\b/.test(`${spelled} ${checker.typeToString(type)}`) ? 'trip' : 'unknown'
  }
  const nothing = (n: ts.Expression) => n.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(n) && n.text === 'undefined')
  /** Is this value held against somebody: an equality with something other than nothing, a membership test, a switch, a key. */
  const compared = (node: ts.Node): boolean => {
    let n = node
    for (;;) {
      const p = n.parent
      if (ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isNonNullExpression(p)) n = p
      else if (ts.isBinaryExpression(p) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(p.operatorToken.kind)) n = p
      else if (ts.isBinaryExpression(p)) return EQUALS.has(p.operatorToken.kind) && !nothing(p.left === n ? p.right : p.left)
      else if (ts.isCallExpression(p)) return p.arguments.includes(n as ts.Expression) && ts.isPropertyAccessExpression(p.expression) && ['includes', 'has', 'indexOf', 'get', 'is'].includes(p.expression.name.text)
      else if (ts.isArrayLiteralExpression(p)) n = p
      else if (ts.isPropertyAccessExpression(p) && p.expression === n) return ['includes', 'indexOf', 'localeCompare'].includes(p.name.text)
      else if (ts.isElementAccessExpression(p)) return p.argumentExpression === n
      else return ts.isSwitchStatement(p) || ts.isCaseClause(p)
    }
  }

  for (const source of program.getSourceFiles()) {
    const file = relative(ROOT, source.fileName)
    if (!files.includes(file) && !made.has(source.fileName)) continue
    const add = (spelled: string) => {
      const key = `${file}: ${spelled.replace(/\s+/g, ' ')}`
      found[key] = (found[key] ?? 0) + 1
    }
    /** Is a local that was given the column compared anywhere in this file. */
    const aliasCompared = (name: ts.Identifier) => {
      const symbol = checker.getSymbolAtLocation(name)
      let yes = false
      const walk = (n: ts.Node) => {
        if (ts.isIdentifier(n) && n !== name && checker.getSymbolAtLocation(n) === symbol && compared(n)) yes = true
        ts.forEachChild(n, walk)
      }
      walk(source)
      return yes
    }
    const read = (node: ts.Expression, on: ts.Expression) => {
      const whose = owner(checker.getTypeAtLocation(on), on.getText(source))
      if (whose === 'other') return
      let value: ts.Node = node
      while (ts.isParenthesizedExpression(value.parent) || ts.isAsExpression(value.parent) || ts.isNonNullExpression(value.parent)) value = value.parent
      const kept = ts.isVariableDeclaration(value.parent) && value.parent.initializer === value && ts.isIdentifier(value.parent.name) ? value.parent.name : null
      if (whose === 'trip' || compared(node) || (kept && aliasCompared(kept))) add(node.getText(source))
    }
    const visit = (node: ts.Node) => {
      if (ts.isPropertyAccessExpression(node) && node.name.text === 'created_by') read(node, node.expression)
      else if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression) && node.argumentExpression.text === 'created_by') read(node, node.expression)
      else if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent) && (node.propertyName ?? node.name).getText(source) === 'created_by') {
        const whose = owner(checker.getTypeAtLocation(node.parent), ts.isVariableDeclaration(node.parent.parent) ? (node.parent.parent.initializer?.getText(source) ?? '') : '')
        if (whose === 'trip' || (whose === 'unknown' && ts.isIdentifier(node.name) && aliasCompared(node.name))) add(`{ ${node.getText(source)} }`)
      } else if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && ['eq', 'neq', 'in', 'is', 'filter', 'or', 'match'].includes(node.expression.name.text)) {
        // a filter of a query on trips
        if (/\b(from|table)(<[^>]*>)?\(\s*['"]trips['"]/.test(node.expression.expression.getText(source)) && node.arguments.some((a) => /\bcreated_by\b/.test(a.getText(source))))
          add(`trips.${node.expression.name.text}(${node.arguments.map((a) => a.getText(source)).join(', ')})`)
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  return found
}

const PLANTED = `
import type { Tables } from '../types/database.types'
type Trip = Tables<'trips'>
declare const supabase: { from(t: string): { select(c: string): { eq(c: string, v: string): unknown } } }
declare function sameId(a: string | null, b: string): boolean
export const renamed = (t: Trip, me: string) => t.created_by === me
export const picked = (row: Pick<Trip, 'created_by'>, me: string) => me !== row?.created_by
export const destructured = (t: Trip, me: string) => { const { created_by } = t; return me === created_by }
export const aliased = (t: Trip, me: string) => { const { created_by: owner } = t; return owner == me }
export const bracketed = (t: Trip | undefined, me: string) => t?.['created_by'] == me
export const handedOn = (t: Trip, me: string) => sameId(t.created_by, me)
export const inAList = (t: Trip, mine: string[]) => mine.includes(t.created_by ?? '')
export const handWritten = (x: { created_by: string }, me: string) => x.created_by === me
export const untyped = (x: any, me: string) => { const made = x?.created_by; return made === me }
export const query = (me: string) => supabase.from('trips').select('id').eq('created_by', me)
// none of these is a trip's creator held against somebody
export const payment = (s: Tables<'settlements'>, me: string) => s.created_by === me
export const todo = ({ created_by }: Tables<'trip_actions'>, me: string) => created_by === me
export const written = (me: string) => ({ created_by: me })
export const present = (x: { created_by?: string | null }) => x.created_by != null
export const shown = (x: { created_by: string }, name: (id: string) => string) => name(x.created_by)
`

describe('a trip maker is checked for only where deleting a trip asks', () => {
  const files = [...sources('src'), ...sources('supabase/functions')]

  it('no screen or function compares a trip’s maker with a person outside the list', () => {
    const found = files.filter((file) => COMPARES.test(readFileSync(file, 'utf8')))
    expect(found.sort()).toEqual(Object.keys(ALLOWED).sort())
  })

  it('would see one', () => {
    for (const line of ['if (trip.created_by === userId)', 'const x = userId === input.tripCreatedBy', 'organiserIds.add(s.trip.created_by)', 'viewer.isTripCreator']) expect(line).toMatch(COMPARES)
  })

  it('reads a trip’s creator column, however it is spelled, only where listed', () => {
    expect(creatorUses(files)).toEqual(Object.fromEntries(Object.entries(COLUMN).map(([key, [n]]) => [key, n])))
  }, 120_000)

  it('would see each spelling, and leaves other tables’ columns alone', () => {
    const uses = creatorUses([], { 'src/test/planted.ts': PLANTED })
    expect(Object.keys(uses).map((k) => k.replace('src/test/planted.ts: ', '')).sort()).toEqual(
      ['t.created_by', 'row?.created_by', '{ created_by }', '{ created_by: owner }', "t?.['created_by']", 'x.created_by', 'x?.created_by', "trips.eq('created_by', me)"].sort())
    // `t.created_by` three times: renamed, handed to a helper, looked for in a list. `x.created_by` once: the hand-written comparison.
    expect([uses['src/test/planted.ts: t.created_by'], uses['src/test/planted.ts: x.created_by']]).toEqual([3, 1])
  }, 120_000)
})
