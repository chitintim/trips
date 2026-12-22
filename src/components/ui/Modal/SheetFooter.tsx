import { useContext, useLayoutEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { SheetFooterContext } from './sheetFooterContext'

/**
 * Buttons pinned under a sheet's scrolling body, from anywhere inside the sheet: the same place, line and padding as `footer` and a SheetForm's button.
 * Use it instead of a `sticky bottom-0` bar. A submit button in here is outside its <form>: give the form an id and the button `form={id}`.
 * Outside a sheet the children are drawn where they are.
 */
export function SheetFooter({ children }: { children: ReactNode }) {
  const footer = useContext(SheetFooterContext)
  const claim = footer?.claim
  useLayoutEffect(() => claim?.(), [claim])
  if (!footer) return <>{children}</>
  return footer.node ? createPortal(children, footer.node) : null
}
