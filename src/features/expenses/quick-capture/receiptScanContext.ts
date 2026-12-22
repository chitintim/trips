import { createContext } from 'react'

/**
 * How the add-expense form reaches the scan around it (the form's props are a fixed interface). Null when the form is not inside
 * the add-expense sheet (editing), and the receipt row then only attaches a file.
 */
export interface ReceiptScan {
  /** "Scan or attach a receipt". */
  onScan: () => void
  /** A photo to attach to the open form without reading it (a failed scan, or the original of one that could not be converted). */
  attachedPath: string | null
}

export const ReceiptScanContext = createContext<ReceiptScan | null>(null)
