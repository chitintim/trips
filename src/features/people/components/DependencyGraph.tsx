import { useMemo } from 'react'
import { Banner, Card, EmptyState, Row, UserAvatar } from '../../../components/ui'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import { buildDependencyGraph, getTopKeystone } from '../lib/dependencyGraph'
import { personName } from '../lib/personName'

interface DependencyGraphProps {
  participants: ParticipantWithUser[]
}

const names = (list: string[]) => (list.length <= 1 ? (list[0] ?? '') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`)

/**
 * "Replies that depend on others": one line for each person whose answer depends on other people (conditional_type 'users'/'both'). The person whose answer would
 * unblock the most others is named above, and people waiting on each other are pointed out.
 */
export function DependencyGraph({ participants }: DependencyGraphProps) {
  const graph = useMemo(() => buildDependencyGraph(participants), [participants])
  const byId = useMemo(() => new Map(participants.map((p) => [p.user_id, p])), [participants])
  const waiters = participants.filter((p) => graph.nodes.get(p.user_id)?.isWaiting)

  if (waiters.length === 0) {
    return <EmptyState compact title="Nobody is waiting on anybody." description="If someone is not sure until others say they're in, it shows here." />
  }

  const keystone = getTopKeystone(graph)
  const key = keystone ? byId.get(keystone.userId) : null
  const nameOf = (id: string) => personName(byId.get(id)?.user)

  return (
    <div className="space-y-4">
      {key && keystone && (
        <Banner>
          If {personName(key.user)} says they're in, {keystone.unlocksCount} {keystone.unlocksCount === 1 ? 'person' : 'people'} could decide.
        </Banner>
      )}
      {waiters.some((p) => graph.nodes.get(p.user_id)?.inCycle) && (
        <Banner tone="warn">Some people are waiting on each other. Neither will be marked Going until one of them decides.</Banner>
      )}
      <Card noPadding className="-mx-[16px]">
        {waiters.map((p) => (
          <Row
            key={p.user_id}
            leading={<UserAvatar avatarData={p.user} size="md" alt="" />}
            title={personName(p.user)}
            meta={`Waiting on ${names((graph.nodes.get(p.user_id)?.dependsOn ?? []).map(nameOf))}`}
          />
        ))}
      </Card>
    </div>
  )
}
