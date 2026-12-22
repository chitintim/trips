#!/usr/bin/env node
// Fails (exit 1) when a design-token text/background pair in src/index.css
// drops below its WCAG ratio, in the light or the dark theme, or a trip tile
// colour in src/styles/trip-tiles.css breaks its rules (either set).
// Usage: node scripts/check-contrast.mjs [--all]
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { checkTripTiles, describeTripTiles, evaluate } from './lib/contrast.mjs'

const read = (path) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')
const css = read('../src/index.css')
const tiles = checkTripTiles(css, read('../src/styles/trip-tiles.css'))
const { results, failures } = evaluate(css)
const show = process.argv.includes('--all') ? results : failures
for (const r of show) {
  console.log(
    `${r.ok ? 'ok  ' : 'FAIL'} ${r.theme.padEnd(5)} ${r.fg} ${r.fgHex} on ${r.bg} ${r.bgHex}: ${r.ratio.toFixed(2)} (needs ${r.min}) ${r.why}`
  )
}
console.log(`${results.length - failures.length}/${results.length} token pairs pass`)
for (const line of describeTripTiles(tiles.summary)) console.log(line)
for (const f of tiles.failures) console.log(`FAIL ${f.set} ${f.theme} ${f.what}: ${f.value.toFixed(2)} (needs ${f.min})`)
console.log(tiles.failures.length ? `${tiles.failures.length} trip tile rules broken` : 'all trip tile rules pass')
process.exit(failures.length || tiles.failures.length ? 1 : 0)
