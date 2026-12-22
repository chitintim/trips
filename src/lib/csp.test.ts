import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { buildCsp, FALLBACK_SUPABASE_ORIGIN, inlineScriptBodies } from './csp'

describe('buildCsp', () => {
  const csp = buildCsp({ scriptHashes: ['AAA=', 'BBB='] })
  const dir = (name: string) => csp.split('; ').find((d) => d.startsWith(name + ' ')) ?? ''
  it('allows only our own scripts plus the hashed inline ones', () => {
    expect(dir('script-src')).toBe("script-src 'self' 'sha256-AAA=' 'sha256-BBB='")
    expect(csp).not.toMatch(/'unsafe-eval'/)
    expect(dir('script-src')).not.toMatch(/unsafe-inline/)
  })
  it('lists the services the app talks to', () => {
    expect(dir('connect-src')).toContain(FALLBACK_SUPABASE_ORIGIN)
    expect(dir('connect-src')).toContain('wss://vrmhwfrpdaiovulornli.supabase.co')
    for (const h of ['api.frankfurter.app', 'open.er-api.com', 'cdn.jsdelivr.net', 'nominatim.openstreetmap.org']) expect(dir('connect-src')).toContain(h)
    expect(dir('img-src')).toContain('https://*.tile.openstreetmap.org')
    expect(dir('img-src')).toContain('blob:')
    expect(dir('frame-src')).toContain('blob:')
  })
  it('uses the build\'s own Supabase origin when given', () => {
    const c = buildCsp({ scriptHashes: [], supabaseOrigin: 'https://abc.supabase.co' })
    expect(c).toContain('wss://abc.supabase.co')
    expect(c).not.toContain('vrmhwfrpdaiovulornli')
  })
  it('shuts the rest', () => {
    expect(csp).toMatch(/default-src 'self'/)
    expect(csp).toMatch(/object-src 'none'/)
    expect(csp).toMatch(/base-uri 'self'/)
  })
})

describe('the whole policy', () => {
  it('is exactly this, directive by directive (change it on purpose, with the thing that needs it)', () => {
    const sb = FALLBACK_SUPABASE_ORIGIN
    const directives = Object.fromEntries(buildCsp({ scriptHashes: ['AAA='] }).split('; ').map((d) => [d.slice(0, d.indexOf(' ')), d.slice(d.indexOf(' ') + 1)]))
    expect(directives).toEqual({
      'default-src': "'self'",
      // our own files and the hashed inline scripts of index.html; never eval
      'script-src': "'self' 'sha256-AAA='",
      // React style attributes, Leaflet, the self-heal box
      'style-src': "'self' 'unsafe-inline'",
      // Leaflet assets, receipt and avatar previews, stored images, map tiles
      'img-src': `'self' data: blob: ${sb} https://*.tile.openstreetmap.org`,
      'font-src': "'self' data:",
      // REST, auth, functions, storage, realtime, exchange rates, currency list, place search
      'connect-src': `'self' blob: data: ${sb} ${sb.replace('https:', 'wss:')} https://api.frankfurter.app https://open.er-api.com https://cdn.jsdelivr.net https://nominatim.openstreetmap.org`,
      // the receipt PDF <iframe> (signed storage address)
      'frame-src': `'self' blob: ${sb}`,
      // sw.js, and the HEIC decoder's blob worker
      'worker-src': "'self' blob:",
      'manifest-src': "'self'",
      'object-src': "'none'",
      'base-uri': "'self'",
      'form-action': "'self'",
    })
  })
})

describe('inlineScriptBodies', () => {
  it('finds inline scripts only, and the hash matches what a browser computes over the exact text', () => {
    const html = '<script src="/a.js"></script><script type="text/javascript">\n  var x = 1\n</script><script type="module" src="/m.js"></script>'
    const bodies = inlineScriptBodies(html)
    expect(bodies).toEqual(['\n  var x = 1\n'])
    expect(createHash('sha256').update(bodies[0], 'utf8').digest('base64')).toHaveLength(44)
  })
})
