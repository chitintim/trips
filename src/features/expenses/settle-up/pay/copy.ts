/**
 * Copy to the clipboard from a tap. Call it straight from the click handler: iOS Safari only allows the write inside the gesture, so nothing is awaited first.
 * Older browsers and non-secure pages get the hidden-textarea way.
 */
export function copyText(text: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return Promise.resolve(legacyCopy(text))
  return navigator.clipboard.writeText(text).then(
    () => true,
    () => legacyCopy(text)
  )
}

function legacyCopy(text: string): boolean {
  if (typeof document === 'undefined' || typeof document.execCommand !== 'function') return false
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px'
  // inside the open sheet if there is one, so its focus trap lets the selection happen
  const host = document.activeElement?.closest('[role="dialog"]') ?? document.body
  host.appendChild(area)
  try {
    area.focus()
    area.select()
    area.setSelectionRange(0, text.length)
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    area.remove()
  }
}
