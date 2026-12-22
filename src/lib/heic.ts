/**
 * iPhone HEIC photos, for receipts and avatars.
 *
 * The converter is `heic-to/csp`: the build that needs no 'unsafe-eval' (the page's Content-Security-Policy forbids it; see csp.ts). It decodes in a
 * worker made from a blob:, which the policy allows with worker-src blob:. It is about 2.7 MB, so it is only fetched for a file that really is HEIC.
 * Every conversion is time-limited: a decoder whose worker died never answers again, and a spinner must not wait for it.
 */
export const PHOTO_WORK_TIMEOUT_MS = 30_000

/** The same brands the converter itself accepts, read from the first 12 bytes. */
const HEIC_BRANDS = ['mif1', 'msf1', 'heic', 'heix', 'hevc', 'hevx']

export async function isHeicFile(file: Blob): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  return HEIC_BRANDS.includes(String.fromCharCode(...head.subarray(8, 12)).replace(/\0/g, ' ').trim())
}

/** Rejects when `work` has not settled after `ms`. */
export function withTimeLimit<T>(work: Promise<T>, ms: number = PHOTO_WORK_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out working on a photo')), ms)
    work.then(
      (value) => { clearTimeout(timer); resolve(value) },
      (error) => { clearTimeout(timer); reject(error) },
    )
  })
}

/** A JPEG copy of a HEIC photo. Rejects (never hangs) when it cannot be made. */
export function heicToJpeg(file: File, quality: number): Promise<File> {
  const convert = async () => {
    const { heicTo } = await import('heic-to/csp')
    const blob = await heicTo({ blob: file, type: 'image/jpeg', quality })
    return new File([blob], file.name.replace(/\.(heic|heif)$/i, '.jpg'), { type: 'image/jpeg' })
  }
  return withTimeLimit(convert())
}
