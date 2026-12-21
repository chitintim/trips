/**
 * public/sw.js and public/manifest.webmanifest are copied by Vite untouched, so they are written with the
 * placeholder base "/trips/" and rewritten after the build to the real base (vite.config.ts). Kept as a pure
 * function in its own file so a unit test can run the very same rewrite the build runs.
 */
export const PLACEHOLDER_BASE = '/trips/'

export function rewriteBase(contents: string, base: string): string {
  return contents.split(PLACEHOLDER_BASE).join(base)
}
