import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { appPath, appPathFor, normaliseBase, APP_BASE } from './appPath'
import { rewriteBase, PLACEHOLDER_BASE } from './rewriteBase'

describe('appPathFor', () => {
  it('joins the base and a path with exactly one slash', () => {
    expect(appPathFor('/', 'login')).toBe('/login')
    expect(appPathFor('/', '/login')).toBe('/login')
    expect(appPathFor('/trips/', 'login')).toBe('/trips/login')
    expect(appPathFor('/trips', '__share-payload__')).toBe('/trips/__share-payload__')
    expect(appPathFor('/', '')).toBe('/')
  })
  it('normaliseBase always ends with a slash', () => {
    expect(normaliseBase('/')).toBe('/')
    expect(normaliseBase('/trips')).toBe('/trips/')
  })
  it('the running app uses its build base (the app is served from the root in tests and on trips.fontem.ai)', () => {
    expect(APP_BASE).toBe('/')
    expect(appPath('login')).toBe('/login')
  })
})

describe('build rewrite of the service worker and manifest', () => {
  const publicFile = (name: string) => readFileSync(resolve(process.cwd(), 'public', name), 'utf-8')
  const shareKeyIn = (js: string) => /const SHARE_PAYLOAD_URL = '([^']+)'/.exec(js)?.[1]

  it('the source files carry the placeholder base', () => {
    expect(publicFile('sw.js')).toContain(PLACEHOLDER_BASE)
    expect(publicFile('manifest.webmanifest')).toContain(`"start_url": "${PLACEHOLDER_BASE}"`)
  })

  it('for base "/", the key sw.js writes equals the key SharePage reads (appPath)', () => {
    const rewritten = rewriteBase(publicFile('sw.js'), '/')
    expect(shareKeyIn(rewritten)).toBe(appPathFor('/', '__share-payload__'))
    expect(shareKeyIn(rewritten)).toBe(appPath('__share-payload__'))
  })

  it('the key follows the base for any base', () => {
    for (const base of ['/', '/trips/', '/app/']) {
      expect(shareKeyIn(rewriteBase(publicFile('sw.js'), base))).toBe(appPathFor(base, '__share-payload__'))
    }
  })

  it('the manifest, share target action and service worker redirect all follow the base', () => {
    const manifest = JSON.parse(rewriteBase(publicFile('manifest.webmanifest'), '/'))
    expect(manifest.start_url).toBe('/')
    expect(manifest.scope).toBe('/')
    expect(manifest.id).toBe('/')
    expect(manifest.share_target.action).toBe('/share-target')
    const sw = rewriteBase(publicFile('sw.js'), '/')
    expect(sw).toContain("const SHARE_TARGET_PATH = '/share-target'")
    expect(sw).toContain("const SHARE_PAGE_PATH = '/share'")
    expect(sw).not.toContain("'/trips/")
  })
})
