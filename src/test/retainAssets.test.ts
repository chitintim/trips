// The deploy scripts that keep the previous release's files (FE-4 step 1). Pure helpers only; the network parts are
// exercised by running the scripts against a local server (see the W1-A report).
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
// @ts-expect-error plain .mjs script, no type declarations
import { extractChunkNames, extractIndexAssets } from '../../scripts/retain-assets.mjs'
// @ts-expect-error plain .mjs script, no type declarations
import { missingAssets } from '../../scripts/check-retained-assets.mjs'

const INDEX = `<!doctype html><html><head>
<link rel="icon" href="/trips/favicon.svg" />
<script type="module" crossorigin src="/trips/assets/index-AbCdEf12.js"></script>
<link rel="modulepreload" crossorigin href="/trips/assets/markdown-ZyXwVu98.js">
<link rel="stylesheet" crossorigin href="/trips/assets/index-QwErTy34.css">
</head><body></body></html>`

describe('extractIndexAssets', () => {
  it('finds script, preload and stylesheet links under /assets/ and ignores everything else', () => {
    const urls = extractIndexAssets(INDEX, 'https://x.github.io/trips/index.html')
    expect(urls).toEqual([
      'https://x.github.io/trips/assets/index-AbCdEf12.js',
      'https://x.github.io/trips/assets/markdown-ZyXwVu98.js',
      'https://x.github.io/trips/assets/index-QwErTy34.css',
    ])
  })
  it('resolves relative links against the page', () => {
    expect(extractIndexAssets('<script src="./assets/a-12345678.js"></script>', 'https://h/trips/index.html')).toEqual(['https://h/trips/assets/a-12345678.js'])
  })
})

describe('extractChunkNames', () => {
  it('finds lazy chunks and stylesheets named inside a built file', () => {
    const js = 'const m=()=>import("./heic-to-Q1w2e3r4.js");x=["assets/Map-9a8b7c6d.css","assets/Map-9a8b7c6d.js"]'
    expect(extractChunkNames(js).sort()).toEqual(['Map-9a8b7c6d.css', 'Map-9a8b7c6d.js', 'heic-to-Q1w2e3r4.js'])
  })
})

describe('missingAssets', () => {
  const dist = mkdtempSync(join(tmpdir(), 'dist-'))
  mkdirSync(join(dist, 'assets'))
  writeFileSync(join(dist, 'assets', 'index-AbCdEf12.js'), 'import("./lazy-Aa11Bb22.js")')
  writeFileSync(join(dist, 'assets', 'markdown-ZyXwVu98.js'), '')
  it('reports a file the old index.html uses that the new build lacks, and a lazy chunk of a present file', async () => {
    expect(await missingAssets(INDEX, 'https://x/trips/index.html', dist)).toEqual(['index-QwErTy34.css', 'lazy-Aa11Bb22.js'])
  })
  it('passes when nothing is missing', async () => {
    writeFileSync(join(dist, 'assets', 'index-QwErTy34.css'), '')
    writeFileSync(join(dist, 'assets', 'lazy-Aa11Bb22.js'), '')
    expect(await missingAssets(INDEX, 'https://x/trips/index.html', dist)).toEqual([])
  })
})
