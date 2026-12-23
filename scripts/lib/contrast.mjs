// WCAG contrast checks for the design tokens in src/index.css, and the rules for the trip tiles in src/styles/trip-tiles.css.
//
// The CSS file is the single source of truth: this module reads the token
// declarations out of it (for the light theme and the dark theme), resolves
// var() and color-mix() references, and measures every foreground/background
// pair the app is allowed to use. scripts/check-contrast.mjs runs it from the
// command line and src/styles/contrast.test.ts runs it under vitest, so a
// token change that makes text unreadable fails CI.

// ---------------------------------------------------------------- CSS reading

function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

/** Walk the CSS and return flat rules: { media, selectors, decls }. */
export function parseCss(cssText) {
  const css = stripComments(cssText)
  const rules = []
  const stack = [] // { header, decls }
  let buf = ''
  const mediaOf = () => stack.map((s) => s.header).filter((h) => h.startsWith('@media') || h.startsWith('@supports')).join(' ')
  for (let i = 0; i < css.length; i++) {
    const ch = css[i]
    if (ch === '{') {
      stack.push({ header: buf.trim(), decls: {} })
      buf = ''
    } else if (ch === '}') {
      const top = stack.pop()
      if (buf.trim()) addDecl(top, buf)
      buf = ''
      if (top && Object.keys(top.decls).length > 0) {
        const parentConds = stack.map((s) => s.header)
        const isAt = top.header.startsWith('@')
        rules.push({
          at: isAt ? top.header : '',
          media: parentConds.filter((h) => h.startsWith('@media')).join(' '),
          selectors: isAt ? [] : top.header.split(',').map((s) => s.trim()),
          decls: top.decls,
        })
      }
    } else if (ch === ';') {
      if (stack.length) addDecl(stack[stack.length - 1], buf)
      buf = ''
    } else {
      buf += ch
    }
  }
  void mediaOf
  return rules
}

function addDecl(frame, raw) {
  const idx = raw.indexOf(':')
  if (idx < 0) return
  const name = raw.slice(0, idx).trim()
  const value = raw.slice(idx + 1).trim()
  if (name.startsWith('--')) frame.decls[name] = value
}

const isDarkMedia = (m) => /prefers-color-scheme:\s*dark/.test(m)

/** How specific a `:root` selector is, or null when it does not match this page. Only the forms the token files use are understood. */
function rootSpecificity(selector, { root, set }) {
  const parts = selector.match(/^:root((?:\.[\w-]+|\[data-trip-set="[\w-]+"\]|:not\(\.[\w-]+\))*)$/)
  if (!parts) return null
  let n = 1
  for (const part of parts[1].match(/\.[\w-]+|\[[^\]]+\]|:not\([^)]*\)/g) ?? []) {
    if (part.startsWith('.') && part.slice(1) !== root) return null
    if (part.startsWith('[') && part.slice('[data-trip-set="'.length, -2) !== set) return null
    if (part.startsWith(':not') && part.slice(':not(.'.length, -1) === root) return null
    n++
  }
  return n
}

/**
 * The variables on :root, cascaded as a browser would: `system` is the OS theme, `root` the class on <html> ('', 'light' or 'dark') and `set`
 * its data-trip-set.
 */
export function cascadeVars(rules, { system, root = '', set = 'cool' }) {
  const matched = []
  rules.forEach((r, order) => {
    if (r.at === '@theme') return matched.push({ specificity: 0, order, decls: r.decls })
    if (r.at || (r.media && !(isDarkMedia(r.media) && system === 'dark'))) return
    const found = r.selectors.map((s) => rootSpecificity(s, { root, set })).filter((n) => n !== null)
    if (found.length) matched.push({ specificity: Math.max(...found), order, decls: r.decls })
  })
  matched.sort((a, b) => a.specificity - b.specificity || a.order - b.order)
  return Object.assign({}, ...matched.map((m) => m.decls))
}

/** Variables in effect for a theme ('light' | 'dark'). */
export function themeVars(rules, theme, set = 'cool') {
  return cascadeVars(rules, { system: theme, root: theme, set })
}

// ----------------------------------------------------------------- colour math

export function parseHex(hex) {
  let h = hex.replace('#', '')
  if (h.length === 3) h = h.split('').map((c) => c + c).join('')
  const n = parseInt(h.slice(0, 6), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

export function toHex([r, g, b]) {
  return '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')
}

export function hslToRgb(h, s, l) {
  s /= 100
  l /= 100
  const k = (n) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  return [f(0) * 255, f(8) * 255, f(4) * 255]
}

function splitTop(str) {
  const out = []
  let depth = 0
  let cur = ''
  for (const ch of str) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) {
      out.push(cur.trim())
      cur = ''
    } else cur += ch
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}

/** Resolve a CSS colour expression to [r,g,b] using the variable map. */
export function resolveColor(expr, vars, depth = 0) {
  if (depth > 20) throw new Error(`Colour reference loop: ${expr}`)
  const v = expr.trim()
  if (v.startsWith('#')) return parseHex(v)
  if (v === 'white') return [255, 255, 255]
  if (v === 'black') return [0, 0, 0]
  const hsl = v.match(/^hsl\(\s*([\d.]+)\s+([\d.]+)%\s+([\d.]+)%\s*\)$/)
  if (hsl) return hslToRgb(Number(hsl[1]), Number(hsl[2]), Number(hsl[3]))
  const ref = v.match(/^var\(\s*(--[\w-]+)\s*(?:,\s*(.+))?\)$/)
  if (ref) {
    const next = vars[ref[1]] ?? ref[2]
    if (next === undefined) throw new Error(`Undefined token ${ref[1]}`)
    return resolveColor(next, vars, depth + 1)
  }
  const mix = v.match(/^color-mix\((.*)\)$/)
  if (mix) {
    const [space, a, b] = splitTop(mix[1])
    if (!/in srgb/.test(space)) throw new Error(`Only srgb color-mix is supported: ${expr}`)
    const parse = (part) => {
      const m = part.match(/^(.*?)(?:\s+([\d.]+)%)?$/)
      return { color: m[1].trim(), pct: m[2] === undefined ? undefined : Number(m[2]) }
    }
    const A = parse(a)
    const B = parse(b)
    let pa = A.pct
    let pb = B.pct
    if (pa === undefined && pb === undefined) pa = pb = 50
    else if (pa === undefined) pa = 100 - pb
    else if (pb === undefined) pb = 100 - pa
    const ca = resolveColor(A.color, vars, depth + 1)
    const cb = resolveColor(B.color, vars, depth + 1)
    const total = pa + pb
    return ca.map((c, i) => (c * pa + cb[i] * pb) / total)
  }
  throw new Error(`Cannot resolve colour: ${expr}`)
}

export function luminance([r, g, b]) {
  const lin = (c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

export function ratio(fg, bg) {
  const a = luminance(fg)
  const b = luminance(bg)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

/** CIEDE2000 distance between two sRGB colours: how different two colours look. About 2 is just noticeable. */
export function deltaE(rgb1, rgb2) {
  const lab = (c) => {
    const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
    const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116)
    const x = f((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047)
    const y = f(0.2126729 * r + 0.7151522 * g + 0.072175 * b)
    const z = f((0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883)
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)]
  }
  const [L1, a1, b1] = lab(rgb1)
  const [L2, a2, b2] = lab(rgb2)
  const rad = Math.PI / 180
  const pow25 = 25 ** 7
  const cBar = (Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2
  const G = 0.5 * (1 - Math.sqrt(cBar ** 7 / (cBar ** 7 + pow25)))
  const A1 = (1 + G) * a1
  const A2 = (1 + G) * a2
  const C1 = Math.hypot(A1, b1)
  const C2 = Math.hypot(A2, b2)
  const hue = (b, a) => (Math.atan2(b, a) / rad + 360) % 360
  const h1 = hue(b1, A1)
  const h2 = hue(b2, A2)
  let dh = 0
  let hBar = h1 + h2
  if (C1 * C2) {
    dh = h2 - h1
    if (dh > 180) dh -= 360
    if (dh < -180) dh += 360
    if (Math.abs(h1 - h2) > 180) hBar += hBar < 360 ? 360 : -360
    hBar /= 2
  }
  const dL = L2 - L1
  const dC = C2 - C1
  const dH = 2 * Math.sqrt(C1 * C2) * Math.sin((dh * rad) / 2)
  const L = (L1 + L2) / 2
  const C = (C1 + C2) / 2
  const T =
    1 - 0.17 * Math.cos((hBar - 30) * rad) + 0.24 * Math.cos(2 * hBar * rad) + 0.32 * Math.cos((3 * hBar + 6) * rad) - 0.2 * Math.cos((4 * hBar - 63) * rad)
  const theta = 30 * Math.exp(-(((hBar - 275) / 25) ** 2))
  const RT = -Math.sin(2 * theta * rad) * 2 * Math.sqrt(C ** 7 / (C ** 7 + pow25))
  const SL = 1 + (0.015 * (L - 50) ** 2) / Math.sqrt(20 + (L - 50) ** 2)
  const SC = 1 + 0.045 * C
  const SH = 1 + 0.015 * C * T
  return Math.sqrt((dL / SL) ** 2 + (dC / SC) ** 2 + (dH / SH) ** 2 + RT * (dC / SC) * (dH / SH))
}

// ------------------------------------------------------------------- the pairs

const SURFACES = ['--surface-page', '--surface-raised', '--surface-sunken', '--surface-sheet', '--surface-bar']
const SOFT = ['--surface-warn-soft', '--surface-danger-soft', '--surface-success-soft']

/**
 * Every foreground/background pair the design system promises is readable.
 * min: 4.5 for text of any size, 3 for large text (18px+ or 14px bold) and
 * for UI parts such as icons, borders that carry meaning and focus rings.
 */
export function tokenPairs() {
  const pairs = []
  const add = (fg, bg, min, why) => pairs.push({ fg, bg, min, why })
  for (const bg of SURFACES) {
    add('--text-primary', bg, 4.5, 'body text')
    add('--text-secondary', bg, 4.5, 'secondary text')
    add('--text-muted', bg, 4.5, 'muted text')
    add('--text-danger', bg, 4.5, 'money owed, errors')
    add('--text-success', bg, 4.5, 'money coming back, success')
    add('--text-warn', bg, 4.5, 'warning text')
  }
  for (const bg of SOFT) {
    add('--text-primary', bg, 4.5, 'text on a tinted card')
    add('--text-secondary', bg, 4.5, 'secondary text on a tinted card')
    add('--text-muted', bg, 4.5, 'muted text on a tinted card')
  }
  add('--text-warn', '--surface-warn-soft', 4.5, 'warning text on its tint')
  add('--text-danger', '--surface-danger-soft', 4.5, 'error text on its tint')
  add('--text-success', '--surface-success-soft', 4.5, 'success text on its tint')
  for (const bg of [...SURFACES, '--action-soft']) add('--text-action', bg, 4.5, 'links and quiet buttons')
  for (const bg of ['--surface-page', '--surface-raised', '--surface-sheet', '--surface-bar']) {
    add('--action', bg, 3, 'focus outline and selected outline')
    add('--border-control', bg, 3, 'field and tick-circle outline')
  }
  add('--action', '--surface-sunken', 3, 'focus outline on a sunken surface')
  add('--text-primary', '--action-soft', 4.5, 'text on a chosen option')
  add('--text-secondary', '--action-soft', 4.5, 'second line on a chosen option')
  add('--text-primary', '--segment-on', 4.5, 'the chosen segment')
  add('--on-action', '--action', 4.5, 'text on a filled button')
  add('--on-action', '--action-pressed', 4.5, 'text on a pressed filled button')
  add('--on-danger', '--danger', 4.5, 'text on a filled destructive button or count')
  return pairs
}

// ------------------------------------------------------------------ trip tiles

export const TRIP_SETS = ['cool', 'wide']
const TILES = [1, 2, 3, 4, 5, 6].map((n) => `--trip-${n}`)
const ACTION_COLOURS = ['--action', '--action-pressed', '--text-action']
const STATUS_COLOURS = ['--danger', '--text-danger', '--text-warn', '--text-success']
/** The one named exception: terracotta (wide set, tile 4) sits nearer the red and the warning brown, in light only. */
export const TERRACOTTA = { set: 'wide', theme: 'light', tile: '--trip-4', floor: 14, against: ['--danger', '--text-danger', '--text-warn'] }
/** How far apart any two tiles of a set must look (CIEDE2000). */
export const tilePairFloor = (set, theme) => (set === 'cool' && theme === 'dark' ? 21 : 23)
export const TILE_TAKEN_FLOOR = 22

/**
 * The rules for the trip tiles, for both sets and both themes, each theme on its own: tiles apart from each other, from the action colour and
 * the status colours of that theme; white words readable; in the dark, the tile seen against a card. `indexCss` gives the app's colours,
 * `tilesCss` the tiles. Returns { failures, summary }: the closest pair and the nearest taken colour of each set and theme.
 */
export function checkTripTiles(indexCss, tilesCss) {
  const app = parseCss(indexCss)
  const tiles = parseCss(tilesCss)
  const failures = []
  const summary = []
  for (const set of TRIP_SETS) {
    for (const theme of ['light', 'dark']) {
      const vars = themeVars(app, theme)
      const own = themeVars(tiles, theme, set)
      const fail = (what, value, min) => failures.push({ set, theme, what, value, min })
      const colours = []
      for (const tile of TILES) {
        // In whole 8-bit steps, as a screen draws it.
        if (own[tile]) colours.push({ tile, rgb: resolveColor(own[tile], vars).map(Math.round) })
        else fail(`${tile} is missing`, 0, 0)
      }
      let pair = null
      colours.forEach((a, i) =>
        colours.slice(i + 1).forEach((b) => {
          const distance = deltaE(a.rgb, b.rgb)
          if (!pair || distance < pair.distance) pair = { a: a.tile, b: b.tile, distance }
          if (distance < tilePairFloor(set, theme)) fail(`${a.tile} and ${b.tile}`, distance, tilePairFloor(set, theme))
        })
      )
      let taken = null
      let excepted = null
      for (const { tile, rgb } of colours) {
        for (const token of [...ACTION_COLOURS, ...STATUS_COLOURS]) {
          const distance = deltaE(rgb, resolveColor(`var(${token})`, vars))
          const special = set === TERRACOTTA.set && theme === TERRACOTTA.theme && tile === TERRACOTTA.tile && TERRACOTTA.against.includes(token)
          const floor = special ? TERRACOTTA.floor : TILE_TAKEN_FLOOR
          if (distance < floor) fail(`${tile} and ${token}`, distance, floor)
          const found = { tile, token, distance }
          if (special) {
            if (!excepted || distance < excepted.distance) excepted = found
          } else if (!taken || distance < taken.distance) taken = found
        }
        const white = ratio(resolveColor(vars['--on-trip'] ?? '#ffffff', vars), rgb)
        if (white < 4.6) fail(`white on ${tile}`, white, 4.6)
        if (theme === 'dark') {
          const card = ratio(rgb, resolveColor('var(--surface-raised)', vars))
          if (card < 1.5) fail(`${tile} against the card`, card, 1.5)
          // The edge drawn round a dark tile (--edge-mix of white in the tile's own colour) is what shows its shape.
          const mix = parseFloat(own['--edge-mix'] ?? '0') / 100
          const edge = ratio(rgb.map((c) => Math.round(c + (255 - c) * mix)), resolveColor('var(--surface-raised)', vars))
          if (edge < 3) fail(`${tile}'s edge against the card`, edge, 3)
        }
      }
      summary.push({ set, theme, pair, taken, excepted })
    }
  }
  return { failures, summary }
}

/** One line for each set and theme. */
export function describeTripTiles(summary) {
  const near = (n) => `${n.tile} ${n.distance.toFixed(1)} from ${n.token}`
  return summary.map(
    (s) =>
      `${s.set} ${s.theme}: closest pair ${s.pair.distance.toFixed(1)} (${s.pair.a}, ${s.pair.b}); nearest action or status colour ${near(s.taken)}` +
      (s.excepted ? `; the exception ${near(s.excepted)}` : '')
  )
}

/** Measure every pair for both themes. Returns { results, failures }. */
export function evaluate(cssText, overrides = {}) {
  const rules = parseCss(cssText)
  const results = []
  for (const theme of ['light', 'dark']) {
    const vars = { ...themeVars(rules, theme), ...overrides[theme] }
    for (const p of tokenPairs()) {
      const fg = resolveColor(`var(${p.fg})`, vars)
      const bg = resolveColor(`var(${p.bg})`, vars)
      const r = ratio(fg, bg)
      results.push({ theme, ...p, ratio: r, fgHex: toHex(fg), bgHex: toHex(bg), ok: r >= p.min })
    }
  }
  return { results, failures: results.filter((r) => !r.ok) }
}
