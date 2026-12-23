import { MetaText } from '../../../components/ui/MetaText'

/** "Before trip · Overdue by 3 days": a line may break between the parts, never inside one, and never leaves a dot hanging. */
export function WholeParts({ text }: { text: string }) {
  return <MetaText text={text} />
}
