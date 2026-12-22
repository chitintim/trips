/**
 * A bank or pay line that only breaks where it can be read: at spaces. A sort code, an account number or a word in brackets stays whole,
 * and only a real web address may break anywhere.
 */
const WEB_ADDRESS = /^(https?:\/\/\S+|([\w-]+\.)+[a-z]{2,}\/\S*)$/i
/** Longer than this and a number may break after all, rather than push the sheet sideways at 320px. */
const WHOLE_UP_TO = 24

export function PayText({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\s+)/).map((part, i) => {
        const cls = WEB_ADDRESS.test(part) ? 'break-all' : /[\d()]/.test(part) && part.length <= WHOLE_UP_TO ? 'whitespace-nowrap' : null
        return cls ? (
          <span key={i} className={cls}>
            {part}
          </span>
        ) : (
          part
        )
      })}
    </>
  )
}

/** "Bank transfer: …", the value moving to its own line when the two do not fit side by side. */
export function PayLine({ label, value }: { label: string; value: string }) {
  return (
    <>
      {label}:{' '}
      <span className="inline-block max-w-full">
        <PayText text={value} />
      </span>
    </>
  )
}
