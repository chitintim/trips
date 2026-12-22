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

describe('inlineScriptBodies', () => {
  it('finds inline scripts only, and the hash matches what a browser computes over the exact text', () => {
    const html = '<script src="/a.js"></script><script type="text/javascript">\n  var x = 1\n</script><script type="module" src="/m.js"></script>'
    const bodies = inlineScriptBodies(html)
    expect(bodies).toEqual(['\n  var x = 1\n'])
    expect(createHash('sha256').update(bodies[0], 'utf8').digest('base64')).toHaveLength(44)
  })
})
