import { createContext, useContext } from 'react'

export const SheetKeyContext = createContext<string | undefined>(undefined)

export function useSheetKey(): string | undefined {
  return useContext(SheetKeyContext)
}
