import { createContext } from 'react'

/** The sheet's pinned footer, for a form inside the sheet that wants its button there (SheetForm). Null outside a sheet. */
export interface SheetFooter {
  /** Where to draw. Null for the first moment, until the sheet is on the page. */
  node: HTMLElement | null
  /** Say the footer is in use, so it is drawn with its line and padding. Returns the way to give it up. */
  claim: () => () => void
}

export const SheetFooterContext = createContext<SheetFooter | null>(null)
