import type { ReactNode } from 'react'
import { SheetKeyContext } from './sheetKeyContext'

/**
 * Names the sheet a page opens, without touching the sheet's own file. Any `Modal` rendered inside takes this as its
 * `historyKey` (so the address reads `?sheet=<key>`), unless it was given its own. A Modal clears the scope for
 * everything inside it, so a confirm dialog opened from a sheet does not share the sheet's name.
 */
export function SheetKeyScope({ sheetKey, children }: { sheetKey: string; children: ReactNode }) {
  return <SheetKeyContext.Provider value={sheetKey}>{children}</SheetKeyContext.Provider>
}

/** Used by Modal to clear the scope for its children. */
export function ClearSheetKey({ children }: { children: ReactNode }) {
  return <SheetKeyContext.Provider value={undefined}>{children}</SheetKeyContext.Provider>
}
