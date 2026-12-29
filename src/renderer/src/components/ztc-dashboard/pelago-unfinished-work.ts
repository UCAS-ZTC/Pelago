// Automatic work whose latest run failed or that stopped by itself, read from what the home page already
// loads. A workflow someone started by hand is left out: they are watching it.
import { useMemo, useState } from 'react'
import type { PelagoPipelineRun } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import type { ZtcEventEnvelope, ZtcEventRule } from '../../../../shared/ztc-events/ztc-event-types'

export type UnfinishedWork = {
  kind: 'schedule' | 'workflow' | 'rule'
  /** Of the task, the workflow or the rule. */
  id: string
  name: string
  runId: string | null
  error: string | null
  occurredAt: number
}

export type AutomaticWorkRecords = {
  events: readonly ZtcEventEnvelope[]
  rules: readonly ZtcEventRule[]
  /** Newest first. */
  runs: readonly PelagoPipelineRun[]
}

const SEEN_KEY_PREFIX = 'pelago.failedSchedulesSeen.v1:'
// The owner said no at a check: not a failure they need to hear about.
const REJECTED_RUN = /^Gate rejected\b/

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function failedTasks(events: readonly ZtcEventEnvelope[]): UnfinishedWork[] {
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
    .filter(([, event]) => event.type === 'automation.failed')
    .map(([id, event]) => ({
      kind: 'schedule',
      id,
      name: text(event.payload.automationName) ?? id,
      runId: text(event.payload.runId),
      error: text(event.result.error),
      occurredAt: event.occurredAt
    }))
}

function failedWorkflows(runs: readonly PelagoPipelineRun[]): UnfinishedWork[] {
  const latest = new Map<string, PelagoPipelineRun>()
  for (const run of runs) {
    if (run.settledAt !== null && !latest.has(run.pipelineId)) {
      latest.set(run.pipelineId, run)
    }
  }
  return [...latest.values()]
    .filter(
      (run) =>
        run.status === 'failed' &&
        (run.triggerKind === 'schedule' || run.triggerKind === 'event') &&
        !REJECTED_RUN.test(run.errorMessage ?? '')
    )
    .map((run) => ({
      kind: 'workflow',
      id: run.pipelineId,
      name: run.pipelineName,
      runId: run.runId,
      error: text(run.errorMessage),
      occurredAt: run.settledAt ?? run.updatedAt
    }))
}

function stoppedRules(rules: readonly ZtcEventRule[]): UnfinishedWork[] {
  return rules
    .filter((rule) => rule.enabled && rule.circuitBroken)
    .map((rule) => ({
      kind: 'rule',
      id: rule.id,
      name: rule.name,
      runId: null,
      error: null,
      occurredAt: rule.trippedAt ?? rule.updatedAt
    }))
}

/** Newest first. Work that succeeded after its failure is left out. */
export function unfinishedWork(
  { events, rules, runs }: AutomaticWorkRecords,
  seenUntil = 0
): UnfinishedWork[] {
  return [...failedTasks(events), ...failedWorkflows(runs), ...stoppedRules(rules)]
    .filter((entry) => entry.occurredAt > seenUntil)
    .sort((a, b) => b.occurredAt - a.occurredAt)
}

function readSeenUntil(hostId: string): number {
  try {
    return Number(window.localStorage.getItem(`${SEEN_KEY_PREFIX}${hostId}`)) || 0
  } catch {
    return 0
  }
}

export function useUnfinishedWork(
  hostId: string,
  { events, rules, runs }: AutomaticWorkRecords
): { unfinished: readonly UnfinishedWork[]; markSeen: () => void } {
  const [seenByHost, setSeenByHost] = useState<Readonly<Record<string, number>>>({})
  const seenUntil = seenByHost[hostId] ?? readSeenUntil(hostId)
  const unfinished = useMemo(
    () => unfinishedWork({ events, rules, runs }, seenUntil),
    [events, rules, runs, seenUntil]
  )
  const markSeen = (): void => {
    const until = unfinished[0]?.occurredAt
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
  return { unfinished, markSeen }
}
