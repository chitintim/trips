/**
 * Every place in `src/` that calls a database function or writes a table, read from the syntax tree (not a text search): each CALL SITE is one entry, so a
 * second write to a table already covered is a new entry. Anything whose function, table or operation cannot be told from the code is an `unknown` entry,
 * which the coverage check accepts only when it is listed with a reason.
 */
import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { ROOT } from '../lib/base.mjs'

export interface Site {
  /** `file#enclosing function kind name[.op]`, numbered when the same one appears twice in a function: stable when lines move. */
  key: string
  kind: 'rpc' | 'table' | 'unknown'
  name?: string
  op?: string
  /** `src/…:line` of the call. */
  at: string
}

const WRITES = new Set(['insert', 'update', 'upsert', 'delete'])
/** Functions that pass their first string argument on to `.rpc()`. */
const RPC_WRAPPERS = new Set(['rpc', 'callRpc', 'callOrThrow', 'atomicRpc', 'moneyRpc'])
const HELPERS: Record<string, string> = { insertIdempotent: 'insert', updateChecked: 'update', deleteChecked: 'delete' }
/** `.from` that is not the database. */
const NOT_DB = /^(Array|Object|Uint8Array|Uint32Array|Float32Array|Float64Array|Buffer)$|\.storage$/

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) return e.name === 'test' ? [] : files(p)
    return /\.tsx?$/.test(e.name) && !/\.(test|spec)\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts') ? [p] : []
  })
}

export function scanSites(root: string = ROOT): Site[] {
  const paths = files(path.join(root, 'src'))
  const program = ts.createProgram(paths, { noLib: true, allowJs: false, jsx: ts.JsxEmit.Preserve, moduleResolution: ts.ModuleResolutionKind.Bundler, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 })
  const checker = program.getTypeChecker()
  const out: Site[] = []

  /** A string literal, or a `const` (here or imported) that is one. */
  const text = (n: ts.Node | undefined): string | null => {
    if (!n) return null
    if (ts.isStringLiteralLike(n)) return n.text
    if (ts.isAsExpression(n) || ts.isParenthesizedExpression(n) || ts.isSatisfiesExpression(n)) return text(n.expression)
    if (!ts.isIdentifier(n)) return null
    let symbol = checker.getSymbolAtLocation(n)
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol)
    const d = symbol?.valueDeclaration
    return d && ts.isVariableDeclaration(d) && ts.getCombinedNodeFlags(d) & ts.NodeFlags.Const ? text(d.initializer) : null
  }

  for (const file of paths) {
    const source = program.getSourceFile(file)!
    const rel = path.relative(root, file)
    const seen = new Map<string, number>()
    const where = (n: ts.Node) => {
      const names: string[] = []
      for (let p: ts.Node | undefined = n.parent; p; p = p.parent) {
        const named = ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p) || ts.isVariableDeclaration(p) || ts.isPropertyAssignment(p)
        if (named && p.name && ts.isIdentifier(p.name) && (!ts.isVariableDeclaration(p) || (p.initializer && (ts.isArrowFunction(p.initializer) || ts.isFunctionExpression(p.initializer))))) names.unshift(p.name.text)
      }
      return names.join('.') || '(module)'
    }
    const add = (node: ts.Node, pos: ts.Node, site: Omit<Site, 'key' | 'at'>) => {
      const base = `${rel}#${where(node)} ${site.kind} ${site.name ?? ''}${site.op ? '.' + site.op : ''}`.trimEnd()
      const n = (seen.get(base) ?? 0) + 1
      seen.set(base, n)
      out.push({ ...site, key: n > 1 ? `${base} (${n})` : base, at: `${rel}:${source.getLineAndCharacterOfPosition(pos.getStart(source)).line + 1}` })
    }

    /** What is done with a table builder: a read is nothing, a write is a site, anything else cannot be told. */
    const builder = (call: ts.Expression, table: string | null, pos: ts.Node) => {
      let node: ts.Node = call
      while (ts.isParenthesizedExpression(node.parent) || ts.isAsExpression(node.parent) || ts.isNonNullExpression(node.parent)) node = node.parent
      const p = node.parent
      if (ts.isPropertyAccessExpression(p) && p.expression === node && ts.isCallExpression(p.parent)) {
        const op = p.name.text
        if (op === 'select') return
        if (WRITES.has(op) && table) return add(call, p.name, { kind: 'table', name: table, op })
        return add(call, pos, { kind: 'unknown', name: `from(${table ?? '?'}).${op}` })
      }
      // kept in a `const`: follow every use of it
      if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) && table) {
        const symbol = checker.getSymbolAtLocation(p.name)
        const uses: ts.Identifier[] = []
        const walk = (n: ts.Node) => { if (ts.isIdentifier(n) && n !== p.name && checker.getSymbolAtLocation(n) === symbol) uses.push(n); ts.forEachChild(n, walk) }
        walk(source)
        if (uses.length && uses.every((u) => ts.isPropertyAccessExpression(u.parent) && u.parent.expression === u && ts.isCallExpression(u.parent.parent))) {
          for (const u of uses) {
            const m = (u.parent as ts.PropertyAccessExpression).name
            if (WRITES.has(m.text)) add(u, m, { kind: 'table', name: table, op: m.text })
            else if (m.text !== 'select') add(u, m, { kind: 'unknown', name: `from(${table}).${m.text}` })
          }
          return
        }
      }
      add(call, pos, { kind: 'unknown', name: `from(${table ?? '?'})` })
    }

    const visit = (node: ts.Node) => {
      const member = ts.isPropertyAccessExpression(node) ? node.name.text : ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression) ? node.argumentExpression.text : null
      if ((member === 'rpc' || member === 'from') && (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && !NOT_DB.test(node.expression.getText(source))) {
        const pos = ts.isPropertyAccessExpression(node) ? node.name : node
        const parent = node.parent
        if (ts.isCallExpression(parent) && parent.expression === node) {
          const first = text(parent.arguments[0])
          if (member === 'from') builder(parent, first, pos)
          else add(node, pos, first ? { kind: 'rpc', name: first } : { kind: 'unknown', name: 'rpc(?)' })
        // a method taken off the client to be called elsewhere; `.from` / `.rpc` on ordinary data (a payment's `from`) is not one
        } else if (/supabase|client\)?$/i.test(node.expression.getText(source))) add(node, pos, { kind: 'unknown', name: `.${member} not called here` })
      }
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        const fn = node.expression.text
        if (RPC_WRAPPERS.has(fn)) {
          const name = text(node.arguments[0]) ?? text(node.arguments[1])
          add(node, node.expression, name ? { kind: 'rpc', name } : { kind: 'unknown', name: `${fn}(?)` })
        } else if (HELPERS[fn]) {
          const table = text(node.arguments[0])
          add(node, node.expression, table ? { kind: 'table', name: table, op: HELPERS[fn] } : { kind: 'unknown', name: `${fn}(?)` })
        } else if (fn === 'table') builder(node, text(node.arguments[0]), node.expression)
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  return out.sort((a, b) => (a.key < b.key ? -1 : 1))
}
