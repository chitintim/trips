#!/usr/bin/env node
// Fails (exit 1) when a design-token text/background pair in src/index.css
// drops below its WCAG ratio, in the light or the dark theme.
// Usage: node scripts/check-contrast.mjs [--all]
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { evaluate } from './lib/contrast.mjs'

const css = readFileSync(fileURLToPath(new URL('../src/index.css', import.meta.url)), 'utf8')
const { results, failures } = evaluate(css)
const show = process.argv.includes('--all') ? results : failures
for (const r of show) {
  console.log(
    `${r.ok ? 'ok  ' : 'FAIL'} ${r.theme.padEnd(5)} ${r.fg} ${r.fgHex} on ${r.bg} ${r.bgHex}: ${r.ratio.toFixed(2)} (needs ${r.min}) ${r.why}`
  )
}
console.log(`${results.length - failures.length}/${results.length} token pairs pass`)
process.exit(failures.length ? 1 : 0)
