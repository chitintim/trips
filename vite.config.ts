import { execSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import process from 'node:process'
import { createHash } from 'node:crypto'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { rewriteBase } from './src/lib/rewriteBase'
import { buildCsp, inlineScriptBodies } from './src/lib/csp'

// Base path is configurable via VITE_BASE. The app is served from the root of
// trips.fontem.ai, so the default is "/". (It used to be "/trips/" when the
// site lived on GitHub Pages under that path.) Code never hard-codes the base:
// it reads it through src/lib/appPath.ts.
const base = process.env.VITE_BASE ?? '/'

// public/manifest.webmanifest and public/sw.js are copied by Vite's static
// public/ passthrough verbatim (unlike index.html, which supports the
// %BASE_URL% placeholder) — they are written with the placeholder base /trips/
// throughout. This plugin rewrites those two files in dist/ after the build to
// the resolved base (a no-op only when the base is itself /trips/).
function rewriteBaseInStaticFiles() {
  return {
    name: 'rewrite-base-in-static-files',
    writeBundle() {
      for (const file of ['manifest.webmanifest', 'sw.js']) {
        const path = resolve(process.cwd(), 'dist', file)
        const contents = readFileSync(path, 'utf-8')
        const rewritten = rewriteBase(contents, base)
        if (rewritten !== contents) writeFileSync(path, rewritten)
      }
    },
  }
}

// The build id the running app reports (X-Client-Info: trips-web/<id>, see src/lib/appVersion.ts) and
// that dist/version.json carries so an open tab can tell a newer deploy exists. deploy.yml passes the
// commit SHA as VITE_APP_BUILD; locally it falls back to the checked-out commit, then to 'dev'.
function resolveBuildId(): string {
  const fromEnv = (process.env.VITE_APP_BUILD || process.env.GITHUB_SHA || '').trim()
  if (fromEnv) return fromEnv.slice(0, 12)
  try {
    return execSync('git rev-parse --short=12 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || 'dev'
  } catch {
    return 'dev'
  }
}
const buildId = resolveBuildId()
const builtAt = new Date().toISOString()

// Emits dist/version.json ({build, builtAt}). It is a plain static file: public/sw.js caches nothing and
// ignores GET, so nothing stands between the app's no-store fetch and the host.
function emitVersionJson() {
  return {
    name: 'emit-version-json',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: buildId, builtAt }) + '\n' })
    },
  }
}

// Adds the Content-Security-Policy <meta> to the BUILT index.html (never the dev server, which needs inline/eval scripts for hot reload).
// The inline <script> blocks of index.html are allowed by their sha256, computed here from the final text. The policy itself lives in
// src/lib/csp.ts (one constant, one-line revert: remove this plugin from `plugins`).
function contentSecurityPolicy(): Plugin {
  let supabaseOrigin = ''
  return {
    name: 'content-security-policy',
    apply: 'build',
    configResolved(config) {
      const env = loadEnv(config.mode, process.cwd(), 'VITE_')
      try { supabaseOrigin = new URL(env.VITE_SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').origin } catch { supabaseOrigin = '' }
    },
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const scriptHashes = inlineScriptBodies(html).map((body) => createHash('sha256').update(body, 'utf8').digest('base64'))
        const csp = buildCsp({ supabaseOrigin, scriptHashes })
        return html.replace(/<meta charset="UTF-8"\s*\/?>/i, (m) => `${m}\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`)
      },
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), rewriteBaseInStaticFiles(), emitVersionJson(), contentSecurityPolicy()],
  base,
  define: {
    __APP_BUILD__: JSON.stringify(buildId),
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          // react-markdown + remark-gfm/remark-breaks (and their
          // micromark/mdast/unified transitive tree) are used eagerly by
          // several always-mounted screens (Home/brief, notes, FAQ,
          // confirmation settings) so they can't be React.lazy-deferred
          // without a loading flash on the most common landing tab. Splitting
          // them into their own vendor chunk (WSH perf pass, plan §16)
          // doesn't reduce total bytes shipped on first load, but keeps them
          // out of the main app chunk so the two cache independently --
          // markdown-renderer code changes far less often than app code.
          markdown: ['react-markdown', 'remark-gfm', 'remark-breaks'],
        },
      },
    },
  },
})
