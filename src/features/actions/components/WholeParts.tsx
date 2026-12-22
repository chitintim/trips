import { Fragment } from 'react'

/** "Before trip · Overdue by 3 days": a line may break between the parts, never inside one. */
export function WholeParts({ text }: { text: string }) {
  return (
    <>
      {text.split(' · ').map((part, i) => (
        <Fragment key={i}>
          {i > 0 && ' · '}
          <span className="whitespace-nowrap">{part}</span>
        </Fragment>
      ))}
    </>
  )
}
