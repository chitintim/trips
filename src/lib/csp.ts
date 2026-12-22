/**
 * The page's Content-Security-Policy, in ONE constant so a problem is a one-line revert (the plan's risk note: a policy can block something
 * real). It is delivered as a <meta http-equiv> tag by the build (vite.config.ts, `contentSecurityPolicy` plugin), because the static host
 * cannot set headers. A meta tag cannot carry `frame-ancestors` or report-only mode, so clickjacking is handled by the frame check at the
 * top of src/main.tsx, and a CSP problem shows up as a console error to look for on each screen before release.
 *
 * Every origin below is one the app really talks to (checked by grep in src/): our Supabase project (data, auth, storage, functions,
 * realtime), the two exchange-rate services and the currency list (src/lib/fx, src/lib/currency.ts), OpenStreetMap tiles and place search
 * (Leaflet maps, src/lib/places). `blob:` is for receipt photos and PDFs shown from a downloaded copy (ReceiptLightbox). Inline <script>
 * blocks in index.html are allowed by hash (the build computes them), never by 'unsafe-inline' or 'unsafe-eval'. style-src keeps 'unsafe-inline'
 * (there is no narrower style-src-attr, so it covers both): React sets style attributes, and Leaflet and index.html's self-heal write styles.
 * worker-src needs blob: because the HEIC photo converter (heic.ts) runs its decoder in a worker made from a blob.
 * A receipt PDF is an <iframe> on a signed Supabase address, hence frame-src; object-src stays 'none' (nothing uses <object> or <embed>).
 */
export const FALLBACK_SUPABASE_ORIGIN = 'https://vrmhwfrpdaiovulornli.supabase.co'

export function buildCsp(opts: { supabaseOrigin?: string; scriptHashes: readonly string[] }): string {
  const supabase = opts.supabaseOrigin || FALLBACK_SUPABASE_ORIGIN
  const realtime = supabase.replace(/^https:/, 'wss:')
  const hashes = opts.scriptHashes.map((h) => `'sha256-${h}'`).join(' ')
  const directives: Array<[string, string]> = [
    ['default-src', "'self'"],
    ['script-src', `'self'${hashes ? ' ' + hashes : ''}`],
    ['style-src', "'self' 'unsafe-inline'"],
    ['img-src', `'self' data: blob: ${supabase} https://*.tile.openstreetmap.org`],
    ['font-src', "'self' data:"],
    [
      'connect-src',
      `'self' blob: data: ${supabase} ${realtime} https://api.frankfurter.app https://open.er-api.com https://cdn.jsdelivr.net https://nominatim.openstreetmap.org`,
    ],
    ['frame-src', `'self' blob: ${supabase}`],
    ['worker-src', "'self' blob:"],
    ['manifest-src', "'self'"],
    ['object-src', "'none'"],
    ['base-uri', "'self'"],
    ['form-action', "'self'"],
  ]
  return directives.map(([k, v]) => `${k} ${v}`).join('; ')
}

/** The inline <script> bodies of an HTML page (those without a src), for hashing. */
export function inlineScriptBodies(html: string): string[] {
  const out: string[] = []
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(html))) {
    if (!/\bsrc\s*=/.test(m[1]) && m[2].trim()) out.push(m[2])
  }
  return out
}
