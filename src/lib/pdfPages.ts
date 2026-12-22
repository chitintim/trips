// Mirrors readPdfPageCount in supabase/functions/parse-receipt/fileType.ts (checked by scripts/check-contract-drift.mjs), so the app
// refuses a PDF before uploading it for exactly the reason the scanner would.

/** Page count read from the file's own page tree, or null when it is not visible (compressed object streams). */
export function readPdfPageCount(bytes: Uint8Array): number | null {
  const text = new TextDecoder('latin1').decode(bytes)
  let best = 0
  let found = false
  for (const obj of text.split('endobj')) {
    if (!/\/Type\s*\/Pages(?![A-Za-z])/.test(obj) || /\/Parent\s+\d+/.test(obj)) continue
    const m = obj.match(/\/Count\s+(\d+)/)
    if (m) { best = Math.max(best, Number(m[1])); found = true }
  }
  const pageObjects = text.match(/\/Type\s*\/Page(?![A-Za-z])/g)
  if (pageObjects) { best = Math.max(best, pageObjects.length); found = true }
  return found ? best : null
}
