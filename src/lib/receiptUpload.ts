/**
 * Receipt Upload Utilities
 *
 * Handles:
 * - HEIC/HEIF to JPEG conversion (for iPhone photos)
 * - Image compression (reduce file size by 70-80%)
 * - Upload to Supabase Storage
 * - File validation
 */

import { supabase } from './supabase'
import { RECEIPT_MAX_PDF_BYTES, RECEIPT_MAX_PDF_BYTES_UNKNOWN_PAGES, RECEIPT_MAX_PDF_MB, RECEIPT_MAX_PDF_PAGES } from './receiptParsing'
import { readPdfPageCount } from './pdfPages'
import { heicToJpeg, isHeicFile, withTimeLimit } from './heic'

/** Progress and file details are for the developer's console only: a production console shows nothing about a receipt. */
const devLog = (...args: unknown[]) => {
  if (import.meta.env.DEV) console.log(...args)
}

// Final size after compression. Must stay below the server's raw image cap
// (MAX_IMAGE_BYTES = 3_600_000 in supabase/functions/parse-receipt/fileType.ts, chosen so the
// base64 request stays under the API's 5 MB per-image limit). 3 MiB = 3_145_728 < 3_600_000.
const MAX_FILE_SIZE_MB = 3
const MAX_ORIGINAL_FILE_SIZE_MB = 15 // Maximum original file size (before compression)
const ALLOWED_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/heic', 'image/heif', 'image/webp', 'image/gif', 'application/pdf']

/** The `accept` attribute for every receipt file picker; mirrors what checkReceiptFile lets through. */
export const RECEIPT_ACCEPT = ALLOWED_TYPES.join(',')

/** One PDF test for the whole upload path: by MIME type, or by extension when the phone reports no type. */
export function isPdfFile(file: { name: string; type: string }): boolean {
  const type = (file.type || '').toLowerCase()
  return type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
}

export interface UploadResult {
  path: string
  size: number
}

/**
 * Convert HEIC/HEIF file to JPEG (see heic.ts). A failure is final and plain; a photo small enough to store as it is can still be attached
 * unconverted (`canKeepOriginal`), though it cannot be scanned.
 */
async function convertHeicToJpeg(file: File): Promise<File> {
  if (!(await isHeicFile(file))) return file
  try {
    return await heicToJpeg(file, 0.8)
  } catch (error) {
    if (import.meta.env.DEV) console.error('HEIC conversion failed:', error)
    const canKeep = file.size <= MAX_FILE_SIZE_MB * 1024 * 1024
    throw new ReceiptUploadError(
      canKeep
        ? "We couldn't open this photo. Choose a different one (a screenshot of it works), or attach the original as it is."
        : "We couldn't open this photo. Choose a different one (a screenshot of it works).",
      false,
      canKeep,
    )
  }
}

/**
 * Compress image file
 *
 * Uses a dynamic import (like convertHeicToJpeg above) so
 * browser-image-compression (~850KB unpacked) is only fetched when a user
 * actually uploads a receipt, not on initial app load (WSH perf pass, plan
 * §16 code-splitting target).
 */
async function compressImage(file: File): Promise<File> {
  // Don't compress PDFs (their size was checked on the way in)
  if (isPdfFile(file)) {
    const contents = await checkPdfContents(file)
    if (!contents.ok) throw new ReceiptUploadError(contents.message, false)
    return file
  }

  try {
    devLog('Compressing image...', {
      originalSize: (file.size / 1024 / 1024).toFixed(2) + 'MB'
    })

    const { default: imageCompression } = await import('browser-image-compression')

    const options = {
      maxSizeMB: 0.5, // Target 500KB
      maxWidthOrHeight: 1920,
      useWebWorker: false, // its worker loads the library from a CDN, which the Content-Security-Policy refuses
      fileType: file.type || undefined
    }

    const compressed = await withTimeLimit(imageCompression(file, options))
    const compressionRatio = ((1 - compressed.size / file.size) * 100).toFixed(0)

    devLog(`Compression successful: ${(file.size / 1024 / 1024).toFixed(2)}MB → ${(compressed.size / 1024 / 1024).toFixed(2)}MB (${compressionRatio}% reduction)`)

    return compressed
  } catch (error) {
    if (import.meta.env.DEV) console.error('Compression failed:', error)
    // Compression is required - we cannot upload uncompressed files
    throw new ReceiptUploadError("We couldn't shrink this photo. Try a different photo or a screenshot.", false)
  }
}

/** A photo as the model can read it: HEIC converted to JPEG, then shrunk (the server refuses raw images over 3.6 MB). Throws ReceiptUploadError. */
export async function prepareImageForReading(file: File): Promise<File> {
  return compressImage(await convertHeicToJpeg(file))
}

export type ReceiptFileCheck = { ok: true } | { ok: false; message: string }

const ALLOWED_EXTENSIONS = ['jpg', 'jpeg', 'png', 'heic', 'heif', 'webp', 'gif', 'pdf']

const EXTENSION_BY_TYPE: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/heic': 'jpg',
  'image/heif': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'application/pdf': 'pdf',
}

/**
 * The file extension used in the storage path: one of the allowed ones, from the name, else from the type,
 * else "jpg". A name like "x.php" or "a.b/../c" never reaches the path.
 */
export function safeReceiptExtension(file: { name: string; type: string }): string {
  const name = file.name.toLowerCase()
  const ext = name.includes('.') ? (name.split('.').pop() ?? '') : ''
  if (ALLOWED_EXTENSIONS.includes(ext)) return ext === 'jpeg' ? 'jpg' : ext
  return EXTENSION_BY_TYPE[(file.type || '').toLowerCase()] ?? 'jpg'
}

/**
 * Error thrown by uploadReceipt. `message` is always plain, user-facing copy;
 * `retryable` says whether trying the same file again could help.
 */
export class ReceiptUploadError extends Error {
  retryable: boolean
  /** True when the same file can still be attached unconverted (`keepOriginal`). */
  canKeepOriginal: boolean
  constructor(message: string, retryable: boolean, canKeepOriginal = false) {
    super(message)
    this.name = 'ReceiptUploadError'
    this.retryable = retryable
    this.canKeepOriginal = canKeepOriginal
  }
}

/**
 * Pre-flight check that mirrors the server (supabase/functions/parse-receipt/fileType.ts):
 * PDFs up to 10 MB; images up to 15 MB as picked (they are compressed to <= 3 MiB
 * before upload, under the server's raw image cap).
 */
export function checkReceiptFile(file: { name: string; type: string; size: number }): ReceiptFileCheck {
  const name = file.name.toLowerCase()
  const ext = name.includes('.') ? name.split('.').pop() ?? '' : ''
  const type = (file.type || '').toLowerCase()
  const typeOk = ALLOWED_TYPES.includes(type)
  // Some phones report an empty type for library files, so a known extension counts too.
  if (!typeOk && !ALLOWED_EXTENSIONS.includes(ext)) {
    return { ok: false, message: "This file type can't be scanned. Use a JPG, PNG, HEIC, WebP, GIF or PDF." }
  }
  if (file.size <= 0) {
    return { ok: false, message: "This file looks empty. Try taking the photo again." }
  }
  const isPdf = isPdfFile(file)
  const mb = file.size / 1024 / 1024
  if (isPdf) {
    if (file.size > RECEIPT_MAX_PDF_BYTES) {
      return { ok: false, message: `This PDF is too large to scan (${mb.toFixed(1)} MB). Use one under ${RECEIPT_MAX_PDF_MB} MB, or enter it yourself.` }
    }
  } else if (mb > MAX_ORIGINAL_FILE_SIZE_MB) {
    return { ok: false, message: `This photo is too big to scan (${mb.toFixed(1)} MB). Try a screenshot or a smaller photo, or enter it yourself.` }
  }
  return { ok: true }
}

/**
 * The server's two rules that need the file's contents: at most 100 pages, and when the page count cannot be read
 * from the file, at most 4 MB. The server measures the stored file's own bytes, so no base64 allowance applies.
 */
export async function checkPdfContents(file: Blob): Promise<ReceiptFileCheck> {
  const pages = readPdfPageCount(new Uint8Array(await file.arrayBuffer()))
  if (pages != null && pages > RECEIPT_MAX_PDF_PAGES) {
    return { ok: false, message: `This PDF is too long to scan (${pages} pages; the most is ${RECEIPT_MAX_PDF_PAGES}). Use a shorter one, or enter it yourself.` }
  }
  if (pages == null && file.size > RECEIPT_MAX_PDF_BYTES_UNKNOWN_PAGES) {
    const mb = (file.size / 1024 / 1024).toFixed(1)
    return { ok: false, message: `This PDF is too large to scan (${mb} MB). Use one under ${RECEIPT_MAX_PDF_BYTES_UNKNOWN_PAGES / 1024 / 1024} MB, or enter it yourself.` }
  }
  return { ok: true }
}

/**
 * Upload receipt to Supabase Storage
 *
 * @param file - File to upload (will be converted/compressed automatically)
 * @param userId - User ID (for organizing files)
 * @param expenseId - Expense ID (optional, for naming)
 * @param opts.keepOriginal - Store a HEIC photo as it is, after it could not be converted
 * @returns Upload result with URL and path
 */
export async function uploadReceipt(
  file: File,
  userId: string,
  expenseId?: string,
  opts: { keepOriginal?: boolean } = {}
): Promise<UploadResult> {
  // Validate file
  const check = checkReceiptFile(file)
  if (!check.ok) {
    throw new ReceiptUploadError(check.message, false)
  }

  try {
    let processedFile: File
    if (opts.keepOriginal && (await isHeicFile(file))) {
      // The bucket checks the type, and some phones report none for these.
      processedFile = new File([file], file.name, { type: file.type || 'image/heic' })
    } else {
      // Step 1: Convert HEIC to JPEG if needed
      processedFile = await convertHeicToJpeg(file)

      // Step 2: Compress image
      processedFile = await compressImage(processedFile)
    }

    // Step 3: Check final size
    const finalSizeMB = processedFile.size / 1024 / 1024
    if (finalSizeMB > MAX_FILE_SIZE_MB) {
      throw new ReceiptUploadError(`This photo is still too big after shrinking it (${finalSizeMB.toFixed(1)} MB). Try a screenshot or a smaller photo.`, false)
    }

    // Step 4: Generate unique filename
    const timestamp = Date.now()
    const randomStr = Math.random().toString(36).substring(7)
    const extension = opts.keepOriginal && processedFile.type.startsWith('image/hei') ? 'heic' : safeReceiptExtension(processedFile)
    const fileName = expenseId
      ? `${expenseId}_${timestamp}_${randomStr}.${extension}`
      : `receipt_${timestamp}_${randomStr}.${extension}`

    // Step 5: Upload to Supabase Storage
    // Path: userId/fileName (for RLS policies)
    const filePath = `${userId}/${fileName}`

    devLog('Uploading to Supabase Storage:', filePath)

    const { data, error } = await supabase.storage
      .from('receipts')
      .upload(filePath, processedFile, {
        cacheControl: '3600',
        upsert: false
      })

    if (error) {
      if (import.meta.env.DEV) console.error('Upload error:', error)
      throw new ReceiptUploadError("We couldn't upload the photo. Check your connection and try again.", true)
    }

    // Bucket is private: callers derive display URLs from `path` via
    // getReceiptUrl() (signed URL), so no URL is returned here.
    return {
      path: data.path,
      size: processedFile.size
    }
  } catch (error: any) {
    if (import.meta.env.DEV) console.error('Receipt upload failed:', error)
    if (error instanceof ReceiptUploadError) throw error
    // Anything else (a dropped connection mid-upload, a library error) must not leak raw text.
    throw new ReceiptUploadError("We couldn't upload the photo. Check your connection and try again.", true)
  }
}

const SIGNED_URL_TTL_SECONDS = 3600 // 1 hour expiry
// Cache slightly shorter than the actual expiry so a signed URL is never
// handed out from cache moments before Supabase itself would reject it.
const SIGNED_URL_CACHE_TTL_MS = 55 * 60 * 1000
const signedUrlCache = new Map<string, { url: string; expiresAt: number }>()

/**
 * Get receipt URL from path
 * Since the bucket is private, we use signed URLs that expire after 1 hour.
 * Cached per path for ~55 minutes so the same receipt shown in two places
 * at once (e.g. a card thumbnail + its lightbox, or a thumbnail re-rendered
 * across list re-renders) doesn't fire a duplicate signed-URL request.
 * `fresh` drops the kept link first: for a second go after one that did not work.
 */
export async function getReceiptUrl(path: string, { fresh = false }: { fresh?: boolean } = {}): Promise<string> {
  if (fresh) signedUrlCache.delete(path)
  const cached = signedUrlCache.get(path)
  if (cached && cached.expiresAt > Date.now()) {
    return cached.url
  }

  const { data, error } = await supabase.storage
    .from('receipts')
    .createSignedUrl(path, SIGNED_URL_TTL_SECONDS)

  if (error) {
    if (import.meta.env.DEV) console.error('Error creating signed URL:', error)
    throw new Error("Couldn't get receipt URL")
  }

  signedUrlCache.set(path, { url: data.signedUrl, expiresAt: Date.now() + SIGNED_URL_CACHE_TTL_MS })
  return data.signedUrl
}
