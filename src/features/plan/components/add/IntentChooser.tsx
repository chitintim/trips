import { Card, Icon, Row } from '../../../../components/ui'
import { INTENT_TILES, MEMBER_HAPPENING_HINT, type AddIntent } from '../../lib/addFlow'

/** First screen (the "+" on a day): plainly worded choices, one row each. */
export function IntentChooser({
  intents,
  onChoose,
  memberHappening = false,
}: {
  intents: AddIntent[]
  onChoose: (intent: AddIntent) => void
  /** A member (not an organiser): the happening row says it is their own plan. */
  memberHappening?: boolean
}) {
  return (
    <Card noPadding className="-mx-[16px] bg-transparent">
      {INTENT_TILES.filter((t) => intents.includes(t.intent)).map((tile) => (
        <Row
          key={tile.intent}
          leading={<Icon name={tile.icon} />}
          title={tile.title}
          meta={memberHappening && tile.intent === 'happening' ? MEMBER_HAPPENING_HINT : tile.hint}
          onClick={() => onChoose(tile.intent)}
        />
      ))}
    </Card>
  )
}
