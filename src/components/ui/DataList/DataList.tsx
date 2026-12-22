import type { ReactNode } from 'react'
import { Card } from '../Card'

export interface DataColumn<T> {
  key: string
  header: string
  cell: (row: T) => ReactNode
  /** Right-aligned, figures of one width. */
  numeric?: boolean
  /** On a phone: the row's title (one column; the first when none says so), a "Header: value" line (default), its header with the
      value under it across the whole width (a name with an address), or left out. */
  phone?: 'title' | 'line' | 'block' | 'hidden'
}

export interface DataListProps<T> {
  /** Names the table for screen readers. */
  label: string
  columns: ReadonlyArray<DataColumn<T>>
  rows: ReadonlyArray<T>
  rowKey: (row: T) => string
  /** Buttons for one row: the last column of the table, under the lines on a phone. */
  actions?: (row: T) => ReactNode
  /** One sentence when there are no rows. */
  empty?: string
}

/** Admin data: a table from 768px, a list of rows below it, so nothing runs off a phone's edge. Both are in the page; CSS shows one. */
export function DataList<T>({ label, columns, rows, rowKey, actions, empty }: DataListProps<T>) {
  if (rows.length === 0 && empty) {
    return (
      <Card>
        <p className="text-body text-[var(--text-muted)]">{empty}</p>
      </Card>
    )
  }
  const title = columns.find((c) => c.phone === 'title') ?? columns[0]
  const lines = columns.filter((c) => c !== title && c.phone !== 'hidden')
  return (
    <Card noPadding>
      <table aria-label={label} className="hidden w-full md:table">
        <thead className="border-b border-[var(--border-subtle)]">
          <tr>
            {columns.map((c) => (
              <th key={c.key} scope="col" className={`px-4 py-3 text-meta font-semibold text-[var(--text-muted)] ${c.numeric ? 'text-right' : 'text-left'}`}>
                {c.header}
              </th>
            ))}
            {actions && (
              <th scope="col" className="px-4 py-3">
                <span className="sr-only">Actions</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={rowKey(row)} className="border-t border-[var(--border-subtle)] first:border-t-0">
              {columns.map((c) => (
                <td key={c.key} className={`break-words px-4 py-3 text-body text-[var(--text-primary)] ${c.numeric ? 'text-right tabular-nums' : ''}`}>
                  {c.cell(row)}
                </td>
              ))}
              {actions && <td className="px-4 py-3">{actions(row)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      <ul aria-label={label} className="md:hidden">
        {rows.map((row) => (
          <li key={rowKey(row)} data-row="" className="row-line space-y-2 p-4">
            <div className="break-words text-body font-medium text-[var(--text-primary)]">{title.cell(row)}</div>
            <dl className="space-y-1">
              {lines.map((c) => (
                <div key={c.key} className={`text-meta ${c.phone === 'block' ? '' : 'flex flex-wrap items-baseline justify-between gap-x-3'}`}>
                  <dt className="text-[var(--text-muted)]">{c.header}</dt>
                  <dd className={`min-w-0 break-words ${c.phone === 'block' ? '' : 'text-right'} text-[var(--text-primary)] ${c.numeric ? 'tabular-nums' : ''}`}>{c.cell(row)}</dd>
                </div>
              ))}
            </dl>
            {actions && <div>{actions(row)}</div>}
          </li>
        ))}
      </ul>
    </Card>
  )
}
