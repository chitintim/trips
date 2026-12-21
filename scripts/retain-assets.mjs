#!/usr/bin/env node
/**
 * Keep the previous releases' hashed assets in the new build (FE-4 step 1, W1-A).
 *
 * The problem: every build renames its JS/CSS files (index-AbC123.js). A browser (or the installed phone app) that cached the OLD
 * index.html asks for the OLD file names. After a deploy those files are gone, so the page goes blank until the person clears
 * their cache. The fix: before the new build is uploaded, copy the files the previous release used into dist/assets/ so both
 * the old and the new index.html still work.
 *
 * What it does (run after `vite build`, before the Pages upload):
 *   1. Reads the manifest the previous deploy published (<site>/assets/retained.json). If there is none (the first deploy that
 *      has this step), it reads the live index.html and follows its script/stylesheet links and the chunk names inside them.
 *   2. Downloads every file the previous release (generation 1) and the one before it (generation 2) used, skipping names that
 *      already exist in dist/assets/ (an unchanged chunk keeps its name).
 *   3. Writes dist/assets/retained.json: this build's own files plus the two generations kept. At the next deploy the oldest
 *      generation falls away, so at most the previous 2 deploys are carried (the plan's cap) and the site does not grow for ever.
 *
 * It never fails the deploy because the live site cannot be read (first deploy, GitHub outage): it warns and ships only the new
 * build. scripts/check-retained-assets.mjs is the separate, strict check that runs afterwards.
 *
 * Why `retained.json` and not `.retained.json` (the plan's name): upload-pages-artifact and GitHub Pages can drop dot-files, and a
 * dropped manifest would silently shorten the retention to one deploy.
 *
 * Usage: node scripts/retain-assets.mjs --site <https://host/base> [--dist dist] [--build <id>]
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'

export const MANIFEST = 'retained.json'

/** Script and stylesheet links in an index.html that point into /assets/ (returned as absolute URLs). */
export function extractIndexAssets(html, indexUrl) {
  const out = new Set()
  for (const m of html.matchAll(/(?:src|href)\s*=\s*["']([^"']+)["']/g)) {
    let u
    try {
      u = new URL(m[1], indexUrl)
    } catch {
      continue
    }
    if (/\/assets\/[^/]+\.(?:js|css)$/.test(u.pathname)) out.add(u.href)
  }
  return [...out]
}

/** Other chunk or stylesheet names mentioned inside a built JS/CSS file ("./heic-to-AbC.js", "assets/x-AbC.css"). */
export function extractChunkNames(text) {
  const out = new Set()
  for (const m of text.matchAll(/(?:\.\/|assets\/)([A-Za-z0-9_.-]+\.(?:js|css))\b/g)) out.add(m[1])
  return [...out]
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function fetchRetry(url, tries = 3) {
  let last
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { redirect: 'follow', headers: { 'user-agent': 'trips-deploy-retain-assets' } })
      if (res.status === 404) return null
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return res
    } catch (e) {
      last = e
      await sleep(500 * (i + 1))
    }
  }
  throw last
}

const isSafeName = (n) => /^[A-Za-z0-9_.-]+$/.test(n) && !n.startsWith('.')

/** Download assets/<name> from the live site into dist/assets. Returns the text for js/css, or null when the file is not there. */
async function pull(assetsUrl, assetsDir, name) {
  const res = await fetchRetry(new URL(name, assetsUrl).href)
  if (!res) return null
  const buf = Buffer.from(await res.arrayBuffer())
  writeFileSync(join(assetsDir, name), buf)
  return buf.toString('utf8')
}

export async function retain({ site, dist = 'dist', build = 'unknown', log = console.log, warn = console.warn }) {
  const base = site.replace(/\/+$/, '')
  const assetsDir = join(dist, 'assets')
  mkdirSync(assetsDir, { recursive: true })
  const assetsUrl = `${base}/assets/`
  const own = readdirSync(assetsDir).filter((n) => isSafeName(n) && n !== MANIFEST).sort()
  const ownSet = new Set(own)

  // 1. What did the previous deploy use?
  let prev = null
  try {
    const res = await fetchRetry(new URL(MANIFEST, assetsUrl).href)
    if (res) prev = await res.json()
  } catch (e) {
    warn(`Could not read the previous manifest (${e.message}); falling back to the live index.html.`)
  }
  const got = new Set()
  let gen1 = [] // the previous release's own files
  let gen2 = [] // the release before that
  let prevBuild = null
  let prev2Build = null
  if (prev && Array.isArray(prev.own)) {
    gen1 = prev.own.filter(isSafeName)
    prevBuild = prev.build ?? null
    const older = Array.isArray(prev.retained) ? prev.retained[0] : null
    if (older && Array.isArray(older.files)) {
      gen2 = older.files.filter(isSafeName)
      prev2Build = older.build ?? null
    }
  } else {
    // First deploy with this step: walk the live page.
    let indexHtml = null
    try {
      const res = await fetchRetry(`${base}/index.html`)
      indexHtml = res ? await res.text() : null
    } catch (e) {
      warn(`Could not read the live index.html (${e.message}); nothing to carry forward.`)
    }
    if (indexHtml) {
      const queue = extractIndexAssets(indexHtml, `${base}/index.html`).map((u) => u.split('/').pop())
      const seen = new Set()
      while (queue.length) {
        const name = queue.shift()
        if (seen.has(name) || !isSafeName(name)) continue
        seen.add(name)
        if (ownSet.has(name)) continue // same name, same content: already in this build
        try {
          const text = await pull(assetsUrl, assetsDir, name)
          if (text === null) {
            warn(`Live site no longer serves ${name}; skipped.`)
            continue
          }
          gen1.push(name)
          got.add(name)
          if (/\.(?:js|css)$/.test(name)) queue.push(...extractChunkNames(text))
        } catch (e) {
          warn(`Could not download ${name} (${e.message}); skipped.`)
        }
      }
    }
  }

  // 2. Fetch what is not already in this build.
  const keep = (names) => names.filter((n) => !ownSet.has(n))
  const fetched = async (names) => {
    const ok = []
    for (const name of keep(names)) {
      if (got.has(name) || existsSync(join(assetsDir, name))) {
        ok.push(name)
        got.add(name)
        continue
      }
      try {
        const text = await pull(assetsUrl, assetsDir, name)
        if (text === null) warn(`Live site no longer serves ${name}; skipped.`)
        else {
          ok.push(name)
          got.add(name)
        }
      } catch (e) {
        warn(`Could not download ${name} (${e.message}); skipped.`)
      }
    }
    return ok
  }
  const kept1 = await fetched(gen1)
  const kept2 = (await fetched(gen2)).filter((n) => !kept1.includes(n))

  // 3. Manifest for the next deploy.
  const manifest = {
    build,
    own,
    retained: [
      { build: prevBuild, files: kept1.sort() },
      { build: prev2Build, files: kept2.sort() },
    ],
  }
  writeFileSync(join(assetsDir, MANIFEST), JSON.stringify(manifest, null, 2) + '\n')
  log(`Retained ${kept1.length} file(s) from the previous release and ${kept2.length} from the one before; this build has ${own.length}.`)
  return manifest
}

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`)
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const site = arg('site', process.env.LIVE_SITE_URL)
  if (!site) {
    console.warn('No --site given: skipping asset retention.')
    process.exit(0)
  }
  retain({ site, dist: arg('dist', 'dist'), build: arg('build', process.env.GITHUB_SHA ?? 'unknown') }).catch((e) => {
    // Retention is a safety net, never a reason to block a release.
    console.warn(`::warning::Asset retention failed: ${e.message}`)
    process.exit(0)
  })
}
