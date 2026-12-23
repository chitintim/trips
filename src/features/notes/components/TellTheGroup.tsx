import { ShareMessageSheet } from '../../../components/ui/ShareMessageSheet'
import { useGroupUpdate } from '../../../lib/queries/useGroupUpdate'
import { useTripSecrets } from '../../../lib/queries/useTripSecrets'
import { setGroupMessage, useGroupMessage } from '../lib/tellGroup'

/** The ready message about a new note, for the organiser to send in the group's own chat. Draws nothing until "Tell the group" is tapped. */
export function TellTheGroup({ tripId }: { tripId: string }) {
  const message = useGroupMessage(tripId)
  const { emailGroup } = useGroupUpdate(tripId, 'note')
  const secrets = useTripSecrets(tripId)
  if (!message) return null
  return <ShareMessageSheet key={message} title="Tell the group" message={message} secrets={secrets} emailGroup={emailGroup} onClose={() => setGroupMessage(null)} />
}
