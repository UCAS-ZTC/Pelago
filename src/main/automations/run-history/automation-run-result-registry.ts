// Active automation run registry and host-verified outcome recording shared by Pelago Direct
// native `run_result` tool and CLI `pelago bot run-result` (via RPC `automation.runResult.set`).
import { basename } from 'node:path'
import type { Automation } from '../../../shared/automations/automation-definition'
import {
  isFinalAutomationRunStatus,
  type AutomationRun
} from '../../../shared/automations/history/automation-run'
import {
  mapRunResultInputToOutcome,
  type AutomationRunDeliverable,
  type AutomationRunOutcome,
  type AutomationRunResultInput
} from '../../../shared/automations/history/automation-run-outcome'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'

export type ActiveAutomationRunHandle = {
  runId: string
  automationId: string
  automationName: string
  botId: string
  sessionId: string
  startedAt: number
}

export type RecordedAutomationRunResult = {
  runId: string
  automationId: string
  result: AutomationRunResultInput
  outcome: AutomationRunOutcome
  summary: string
  needs?: string
  deliverables: AutomationRunDeliverable[]
  recordedAt: number
}

export type AutomationRunResultResponse = {
  ok: true
  runId: string
  automationId: string
  result: AutomationRunResultInput
  outcome: AutomationRunOutcome
  summary: string
  needs?: string
  deliverables?: AutomationRunDeliverable[]
}

const activeByRunId = new Map<string, ActiveAutomationRunHandle>()
const activeBySessionId = new Map<string, ActiveAutomationRunHandle>()
const recordedByRunId = new Map<string, RecordedAutomationRunResult>()
const MAX_RECORDED_RESULTS = 512

export function registerActiveAutomationRun(handle: ActiveAutomationRunHandle): void {
  activeByRunId.set(handle.runId, handle)
  if (handle.sessionId) {
    activeBySessionId.set(handle.sessionId, handle)
  }
}

export function unregisterActiveAutomationRun(runId: string): void {
  const existing = activeByRunId.get(runId)
  if (!existing) {
    return
  }
  activeByRunId.delete(runId)
  if (existing.sessionId && activeBySessionId.get(existing.sessionId)?.runId === runId) {
    activeBySessionId.delete(existing.sessionId)
  }
}

export function isActiveAutomationRunLive(runId: string): boolean {
  return activeByRunId.has(runId)
}

export function findActiveAutomationRunBySession(
  sessionId: string | undefined,
  storeRuns?: readonly AutomationRun[],
  storeAutomations?: readonly Automation[]
): ActiveAutomationRunHandle | null {
  if (!sessionId) {
    return null
  }
  const live = activeBySessionId.get(sessionId)
  if (live) {
    return live
  }
  if (!storeRuns) {
    return null
  }
  // Fallback for runs recovered after restart or dispatched directly through the store.
  const run = storeRuns.find(
    (entry) =>
      entry.sessionKind === 'chat' &&
      entry.chatSessionId === sessionId &&
      !isFinalAutomationRunStatus(entry.status)
  )
  if (!run) {
    return null
  }
  const automation = storeAutomations?.find((entry) => entry.id === run.automationId)
  if (!automation?.bot?.botId) {
    return null
  }
  return {
    runId: run.id,
    automationId: automation.id,
    automationName: automation.name,
    botId: automation.bot.botId,
    sessionId,
    startedAt: run.startedAt ?? run.dispatchedAt ?? run.createdAt
  }
}

export function peekRecordedAutomationRunResult(
  runId: string
): RecordedAutomationRunResult | null {
  return recordedByRunId.get(runId) ?? null
}

export function consumeRecordedAutomationRunResult(
  runId: string
): RecordedAutomationRunResult | null {
  const entry = recordedByRunId.get(runId) ?? null
  if (entry) {
    recordedByRunId.delete(runId)
  }
  return entry
}

export function clearAutomationRunResultRegistryForTests(): void {
  activeByRunId.clear()
  activeBySessionId.clear()
  recordedByRunId.clear()
}

function normalizeDeliverablePaths(paths?: readonly string[]): AutomationRunDeliverable[] {
  if (!Array.isArray(paths) || paths.length === 0) {
    return []
  }
  const seen = new Set<string>()
  const out: AutomationRunDeliverable[] = []
  for (const raw of paths) {
    if (typeof raw !== 'string') {
      continue
    }
    const trimmed = raw.trim()
    if (!trimmed || seen.has(trimmed)) {
      continue
    }
    seen.add(trimmed)
    out.push({ name: basename(trimmed) || trimmed, path: trimmed })
    if (out.length >= 20) {
      break
    }
  }
  return out
}

function resolveVerifiedActiveRun(
  runtime: Pick<OrcaRuntimeService, 'listAutomations' | 'listAutomationRuns'>,
  input: { callerSessionId: string; callerBotId: string; runId?: string }
): ActiveAutomationRunHandle {
  const liveBySession = activeBySessionId.get(input.callerSessionId)
  if (liveBySession) {
    if (liveBySession.botId !== input.callerBotId) {
      throw new Error('This scheduled run belongs to another employee.')
    }
    if (input.runId && liveBySession.runId !== input.runId) {
      throw new Error('The specified runId does not match the active scheduled run in this chat.')
    }
    return liveBySession
  }
  const automations = (() => {
    try {
      return runtime.listAutomations()
    } catch {
      return []
    }
  })()
  const runs = (() => {
    try {
      return runtime.listAutomationRuns()
    } catch {
      return []
    }
  })()
  const matched = input.runId
    ? runs.find((entry) => entry.id === input.runId && !isFinalAutomationRunStatus(entry.status))
    : runs.find(
        (entry) =>
          entry.sessionKind === 'chat' &&
          entry.chatSessionId === input.callerSessionId &&
          !isFinalAutomationRunStatus(entry.status)
      )
  if (!matched) {
    throw new Error('run-result is only available during an active scheduled or event-triggered run.')
  }
  if (matched.chatSessionId !== input.callerSessionId) {
    throw new Error('This scheduled run belongs to another chat session.')
  }
  const automation = automations.find((entry) => entry.id === matched.automationId)
  if (!automation?.bot || automation.bot.botId !== input.callerBotId) {
    throw new Error('This scheduled run belongs to another employee.')
  }
  return {
    runId: matched.id,
    automationId: automation.id,
    automationName: automation.name,
    botId: automation.bot.botId,
    sessionId: input.callerSessionId,
    startedAt: matched.startedAt ?? matched.dispatchedAt ?? matched.createdAt
  }
}

/**
 * Host-verified entry point shared by Pelago Direct `run_result` and CLI `pelago bot run-result`.
 * Verifies the caller bot and chat session own an active non-final automation run, then stores the outcome.
 */
export function recordVerifiedAutomationRunResult(
  runtime: Pick<OrcaRuntimeService, 'listAutomations' | 'listAutomationRuns'>,
  input: {
    callerSessionId: string
    callerBotId: string
    result: AutomationRunResultInput
    summary: string
    needs?: string
    deliverables?: readonly string[]
    runId?: string
  }
): AutomationRunResultResponse {
  const active = resolveVerifiedActiveRun(runtime, {
    callerSessionId: input.callerSessionId,
    callerBotId: input.callerBotId,
    runId: input.runId
  })
  const summary = input.summary.trim().slice(0, 500)
  if (!summary) {
    throw new Error('A one-line summary is required when reporting a scheduled run result.')
  }
  const outcome = mapRunResultInputToOutcome(input.result)
  const rawNeeds = input.needs?.trim().slice(0, 500)
  const needs = outcome === 'needs_owner' ? rawNeeds || summary : rawNeeds || undefined
  const deliverables = normalizeDeliverablePaths(input.deliverables)

  if (recordedByRunId.size >= MAX_RECORDED_RESULTS) {
    const oldest = recordedByRunId.keys().next().value
    if (oldest !== undefined) {
      recordedByRunId.delete(oldest)
    }
  }
  recordedByRunId.set(active.runId, {
    runId: active.runId,
    automationId: active.automationId,
    result: input.result,
    outcome,
    summary,
    ...(needs ? { needs } : {}),
    deliverables,
    recordedAt: Date.now()
  })

  return {
    ok: true,
    runId: active.runId,
    automationId: active.automationId,
    result: input.result,
    outcome,
    summary,
    ...(needs ? { needs } : {}),
    ...(deliverables.length > 0 ? { deliverables } : {})
  }
}

/** Collects files written by the employee during this run session and merges reported deliverables. */
export async function collectAutomationRunDeliverables(
  runtime: Pick<OrcaRuntimeService, 'pelagoOrg'>,
  input: {
    botId: string
    sessionId: string
    sinceMs: number
    reported?: readonly AutomationRunDeliverable[]
  }
): Promise<AutomationRunDeliverable[]> {
  const out: AutomationRunDeliverable[] = []
  const seen = new Set<string>()
  const push = (name: string, path: string) => {
    const cleanPath = path.trim()
    if (!cleanPath || seen.has(cleanPath) || out.length >= 20) {
      return
    }
    seen.add(cleanPath)
    out.push({ name: name.trim() || basename(cleanPath) || cleanPath, path: cleanPath })
  }
  for (const item of input.reported ?? []) {
    push(item.name, item.path)
  }
  try {
    const audits = await runtime.pelagoOrg.listFileAuditsBy(input.botId, 40)
    for (const audit of audits) {
      if (audit.createdAt < input.sinceMs - 1_000 || !audit.afterJson) {
        continue
      }
      try {
        const after = JSON.parse(audit.afterJson) as Record<string, unknown>
        if (
          after.kind !== 'exec_file_after' ||
          after.op === 'delete' ||
          after.sessionId !== input.sessionId
        ) {
          continue
        }
        const path = typeof after.path === 'string' ? after.path : ''
        const display = typeof after.displayPath === 'string' ? after.displayPath : path
        if (path) {
          push(basename(display) || basename(path), path)
        }
      } catch {
        // Ignore unparseable audit payload.
      }
    }
  } catch {
    // Non-fatal: deliverable collection must never block run completion.
  }
  return out
}
