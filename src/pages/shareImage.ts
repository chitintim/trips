/**
 * A shared photo arrives from the phone as it was taken (often several MB, sometimes HEIC), which `ingest` refuses.
 * It is converted and shrunk the same way a receipt photo is before it is sent.
 */
import { prepareImageForReading } from '../lib/receiptUpload'
import type { SharePayload, SharedImage } from './shareFlow'

export async function readyShareImage(payload: SharePayload, prepare: (file: File) => Promise<File> = prepareImageForReading): Promise<SharePayload> {
  const first = payload.images[0]
  if (!first) return payload
  const bytes = Uint8Array.from(atob(first.base64), (c) => c.charCodeAt(0))
  const file = await prepare(new File([bytes], first.name || 'shared.jpg', { type: first.media_type }))
  const image: SharedImage = { name: file.name, media_type: file.type || first.media_type, base64: await toBase64(file) }
  return { ...payload, images: [image] }
}

async function toBase64(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}
