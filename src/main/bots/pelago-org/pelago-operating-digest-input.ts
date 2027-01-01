// What a briefing is built from, with every name scrubbed of secrets before it can reach the shared card.
import {
  buildPelagoOperatingDigest,
  type PelagoOperatingDigestInput
} from '../../../shared/ztc-bots/pelago-operating-digest'
import { eventTextAt } from '../../../shared/ztc-events/ztc-event-result-words'
import {
  cleanText,
  HOST_DIGEST_EVENT_LIMIT,
  type HostOperatingDigestSnapshot
} from './pelago-operating-digest-context'

const NAME_FIELDS = ['title', 'automationName', 'pipelineName', 'prKey'] as const
const LINK_FIELDS = ['delegationId', 'automationId', 'botId'] as const

type SnapshotFields = Pick<
  PelagoOperatingDigestInput,
  | 'eventsTruncated'
  | 'eventFetchLimit'
  | 'bots'
  | 'delegations'
  | 'pendingProposalCount'
  | 'openCounts'
  | 'events'
  | 'rules'
  | 'finops'
>

export function buildHostOperatingDigest(
  snapshot: HostOperatingDigestSnapshot,
  options: Omit<PelagoOperatingDigestInput, keyof SnapshotFields>
): ReturnType<typeof buildPelagoOperatingDigest> {
  const name = (raw: string): string => cleanText(raw, snapshot.secrets, 80)
  const fields: SnapshotFields = {
    eventsTruncated: snapshot.eventsTruncated,
    eventFetchLimit: HOST_DIGEST_EVENT_LIMIT,
    bots: snapshot.bots.map((bot) => ({
      id: bot.id,
      name: name(bot.name),
      paused: Boolean(bot.paused)
    })),
    delegations: snapshot.delegations.map((task) => ({ ...task, title: name(task.title) })),
    pendingProposalCount: snapshot.pendingProposals.length,
    openCounts: snapshot.openCounts,
    events: snapshot.events.map(({ eventId, type, occurredAt, actorBotId, payload, result }) => ({
      eventId,
      type,
      occurredAt,
      ...(actorBotId ? { actorBotId } : {}),
      payload: {
        ...Object.fromEntries(NAME_FIELDS.map((key) => [key, name(eventTextAt(payload, key))])),
        ...Object.fromEntries(LINK_FIELDS.map((key) => [key, eventTextAt(payload, key)])),
        delegationHandled: payload?.delegationHandled,
        automationHandled: payload?.automationHandled
      },
      result
    })),
    rules: snapshot.rules.map((rule) => ({ ...rule, name: name(rule.name) })),
    finops: snapshot.finops
  }
  return buildPelagoOperatingDigest({ ...options, ...fields })
}
