/** The box on the receiver's card: what the payment means if it arrived and if it did not (141 section 1.4). */
import type { ReceiverWords } from '../confirmPayments'

export function ConfirmBody({ words, note }: { words: ReceiverWords | null; note?: string | null }) {
  if (!words && !note) return null
  // A tinted box with no icon: beside one, an amount is broken in two at large text on a small phone.
  return (
    <div className={`break-words rounded-control p-[8px] text-body text-[var(--text-primary)] ${words?.tone === 'warn' ? 'bg-[var(--surface-warn-soft)]' : 'bg-[var(--surface-sunken)]'}`}>
      {note && <p>{note}</p>}
      {words?.first && <p>{words.first}</p>}
      {words?.outcome && <p>{words.outcome}</p>}
    </div>
  )
}
