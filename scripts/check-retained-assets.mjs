#!/usr/bin/env node
/**
 * Strict check that runs after scripts/retain-assets.mjs (FE-4 step 1, W1-A): every script and stylesheet the CURRENTLY LIVE
 * index.html references (and every chunk those files name) must exist in dist/assets/. If one is missing, the release would strand
 * anyone holding the old index.html on a blank page, so the deploy stops.
 *
 * If the live site cannot be reached or has no index.html (very first deploy), there is nothing to protect: it warns and passes.
 *
 * Usage: node scripts/check-retained-assets.mjs --site <https://host/base> [--dist dist]
 *        node scripts/check-retained-assets.mjs --previous-index <file> --dist dist     (offline form, used by the tests)
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { extractChunkNames, extractIndexAssets } from './retain-assets.mjs'

async function getText(url, tries = 3) {
  let last
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { redirect: 'follow', headers: { 'user-agent': 'trips-deploy-check-assets' } })
      if (res.status === 404) return null
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return await res.text()
    } catch (e) {
      last = e
      await new Promise((r) => setTimeout(r, 500 * (i + 1)))
    }
  }
  throw last
}

/**
 * Returns the names the previous index.html uses (directly, or as chunks named inside those files) that are missing from distDir.
 * `liveHas(name)` (optional, async) says whether the live site really serves a chunk name that only appears as text inside a file;
 * without it, every content-hashed chunk name found in text is required.
 */
export async function missingAssets(indexHtml, indexUrl, distDir, liveHas = async () => true) {
  const assetsDir = join(distDir, 'assets')
  const missing = []
  const seen = new Set()
  const queue = extractIndexAssets(indexHtml, indexUrl).map((u) => ({ name: u.split('/').pop(), direct: true }))
  while (queue.length) {
    const { name, direct } = queue.shift()
    if (seen.has(name)) continue
    seen.add(name)
    const file = join(assetsDir, name)
    if (!existsSync(file)) {
      if (direct || (await liveHas(name))) missing.push(name)
      continue
    }
    if (/\.(?:js|css)$/.test(name)) {
      // Only names that look like content-hashed Vite output (name-HASH.ext) count as chunks.
      for (const c of extractChunkNames(readFileSync(file, 'utf8'))) if (/-[A-Za-z0-9_-]{6,}\.(?:js|css)$/.test(c)) queue.push({ name: c, direct: false })
    }
  }
  return missing
}

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`)
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const dist = arg('dist', 'dist')
  const prevFile = arg('previous-index', null)
  let html
  let url
  if (prevFile) {
    html = readFileSync(prevFile, 'utf8')
    url = arg('index-url', 'https://example.invalid/trips/index.html')
  } else {
    const site = (arg('site', process.env.LIVE_SITE_URL) ?? '').replace(/\/+$/, '')
    if (!site) {
      console.warn('::warning::No --site given: the retained-assets check was skipped.')
      process.exit(0)
    }
    url = `${site}/index.html`
    try {
      html = await getText(url)
    } catch (e) {
      console.warn(`::warning::Could not read the live index.html (${e.message}); the retained-assets check was skipped.`)
      process.exit(0)
    }
    if (html === null) {
      console.warn('::warning::The live site has no index.html yet; the retained-assets check was skipped.')
      process.exit(0)
    }
  }
  const liveHas = prevFile
    ? async () => true
    : async (name) => {
        try {
          return (await getText(new URL(`assets/${name}`, url.replace(/index\.html$/, '')).href, 2)) !== null
        } catch {
          return true
        }
      }
  const missing = await missingAssets(html, url, dist, liveHas)
  if (missing.length) {
    console.error(`::error::The new build is missing ${missing.length} file(s) the live index.html still uses: ${missing.join(', ')}`)
    process.exit(1)
  }
  console.log('Every asset the live index.html uses is present in the new build.')
}
