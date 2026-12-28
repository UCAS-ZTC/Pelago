// Scheduled tasks whose latest run failed, read from the events the home page already loads.
import { useMemo, useState } from 'react'
import type { ZtcEventEnvelope } from '../../../../shared/ztc-events/ztc-event-types'

export type FailedSchedule = {
  automationId: string
  name: string
  runId: string | null
  error: string | null
  occurredAt: number
}

const SEEN_KEY_PREFIX = 'pelago.failedSchedulesSeen.v1:'

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

/** Newest first. A task that succeeded after its failure is left out. */
export function failedSchedules(
  events: readonly ZtcEventEnvelope[],
  seenUntil = 0
): FailedSchedule[] {
  const latest = new Map<string, ZtcEventEnvelope>()
  for (const event of events) {
    const id = text(event.payload.automationId)
    if (!id || (event.type !== 'automation.failed' && event.type !== 'automation.completed')) {
      continue
    }
    if (event.occurredAt >= (latest.get(id)?.occurredAt ?? 0)) {
      latest.set(id, event)
    }
  }
  return [...latest]
    .filter(([, event]) => event.type === 'automation.failed' && event.occurredAt > seenUntil)
    .map(([automationId, event]) => ({
      automationId,
      name: text(event.payload.automationName) ?? automationId,
      runId: text(event.payload.runId),
      error: text(event.result.error),
      occurredAt: event.occurredAt
    }))
    .sort((a, b) => b.occurredAt - a.occurredAt)
}

function readSeenUntil(hostId: string): number {
  try {
    return Number(window.localStorage.getItem(`${SEEN_KEY_PREFIX}${hostId}`)) || 0
  } catch {
    return 0
  }
}

export function useFailedSchedules(
  hostId: string,
  events: readonly ZtcEventEnvelope[]
): { failed: readonly FailedSchedule[]; markSeen: () => void } {
  const [seenByHost, setSeenByHost] = useState<Readonly<Record<string, number>>>({})
  const seenUntil = seenByHost[hostId] ?? readSeenUntil(hostId)
  const failed = useMemo(() => failedSchedules(events, seenUntil), [events, seenUntil])
  const markSeen = (): void => {
    const until = failed[0]?.occurredAt
    if (until === undefined) {
      return
    }
    setSeenByHost((previous) => ({ ...previous, [hostId]: until }))
    try {
      window.localStorage.setItem(`${SEEN_KEY_PREFIX}${hostId}`, String(until))
    } catch {
      // The notice stays away for this visit only.
    }
  }
  return { failed, markSeen }
}
