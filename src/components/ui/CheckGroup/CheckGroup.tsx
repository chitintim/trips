import type { ReactNode } from 'react'
import { LABEL_CLASS } from '../labelClass'

export interface CheckGroupProps {
  legend: ReactNode
  /** What `MissingField.field` names. */
  id?: string
  children: ReactNode
}

/** Two or more CheckRows that answer one thing, 8px apart. */
export function CheckGroup({ legend, id, children }: CheckGroupProps) {
  return (
    <fieldset id={id} className="flex min-w-0 flex-col gap-2 rounded-control">
      <legend className={`mb-1 ${LABEL_CLASS}`}>{legend}</legend>
      {children}
    </fieldset>
  )
}
