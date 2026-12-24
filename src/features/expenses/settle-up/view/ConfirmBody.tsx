/** The box on the receiver's card: what the payment means if it arrived and if it did not (141 section 1.4). */
import { Banner } from '../../../../components/ui'
import type { ReceiverWords } from '../confirmPayments'

export function ConfirmBody({ words, note }: { words: ReceiverWords | null; note?: string | null }) {
  if (!words && !note) return null
  return (
    <Banner tone={words?.tone === 'warn' ? 'warn' : 'neutral'}>
      {note && <p>{note}</p>}
      {words?.first && <p>{words.first}</p>}
      {words?.outcome && <p>{words.outcome}</p>}
    </Banner>
  )
}
