// Fail-closed global automation emergency stop state reader, cache, and held-work inventory.
import {
  EMERGENCY_STOP_DEFERRED_REASON_PREFIX,
  EMERGENCY_STOP_ONCE_REASON,
  EMERGENCY_STOP_ZTC_EVENT_REASON,
  type AutomationEmergencyStopState,
  type AutomationEmergencyStopStatusResponse,
  type EmergencyStopHeldItemSummary
} from '../../../shared/automations/automation-emergency-stop'
import type { Automation } from '../../../shared/automations/automation-definition'
import type { Bot } from '../../../shared/bot-types'
import { onceClaimed, onceDueAt } from '../../../shared/automation-once'
import type { PelagoDeferredAutomationEventRecord } from '../../bots/pelago-org/pelago-automation-deferred-events-queries'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'

type RuntimeEmergencyStopDeps = Partial<
  Pick<OrcaRuntimeService, 'pelagoOrg' | 'listAutomations' | 'listAutomationRuns'>
>

const cachedStateByRuntime = new WeakMap<object, AutomationEmergencyStopState>()
const replayingByRuntime = new WeakMap<object, boolean>()
let activeRuntimeEmergencyCheck: (() => Promise<boolean>) | null = null
let activeRuntimeAutoSessionCheck: ((sessionId: string) => Promise<boolean>) | null = null

/** Registers the active host's emergency-stop predicate for decoupled subsystems (e.g. usage-limit auto-continue). */
export function registerActiveEmergencyStopCheck(
  fn: (() => Promise<boolean>) | null
): void {
  activeRuntimeEmergencyCheck = fn
}

/** Registers the active host's automatic-session classifier (returns false on unknown/unreadable so owner chats continue). */
export function registerActiveAutomaticSessionCheck(
  fn: ((sessionId: string) => Promise<boolean>) | null
): void {
  activeRuntimeAutoSessionCheck = fn
}

export async function isActiveHostEmergencyStopped(): Promise<boolean> {
  if (!activeRuntimeEmergencyCheck) {
    return false
  }
  try {
    return await activeRuntimeEmergencyCheck()
  } catch {
    return true
  }
}

export async function isActiveHostAutomaticSession(sessionId: string): Promise<boolean> {
  if (!activeRuntimeAutoSessionCheck) {
    return false
  }
  try {
    return await activeRuntimeAutoSessionCheck(sessionId)
  } catch {
    return false
  }
}

export function defaultNotStoppedEmergencyState(): AutomationEmergencyStopState {
  return {
    stopped: false,
    unreadable: false,
    unreadableReason: null,
    stoppedAt: null,
    stoppedByKind: null,
    stoppedByBotId: null,
    stoppedByName: null,
    reason: null,
    resumedAt: null,
    replayingHeld: false,
    updatedAt: 0
  }
}

export function unreadableEmergencyState(error: unknown): AutomationEmergencyStopState {
  return {
    stopped: true,
    unreadable: true,
    unreadableReason: error instanceof Error ? error.message : String(error),
    stoppedAt: null,
    stoppedByKind: null,
    stoppedByBotId: null,
    stoppedByName: null,
    reason: null,
    resumedAt: null,
    replayingHeld: false,
    updatedAt: Date.now()
  }
}

export function cacheRuntimeEmergencyStopState(
  runtime: object,
  state: AutomationEmergencyStopState
): void {
  cachedStateByRuntime.set(runtime, state)
}

export function getCachedRuntimeEmergencyStopState(
  runtime: object | null | undefined
): AutomationEmergencyStopState | null {
  return runtime ? (cachedStateByRuntime.get(runtime) ?? null) : null
}

export function isRuntimeEmergencyStopReplaying(runtime: object | null | undefined): boolean {
  return runtime ? replayingByRuntime.get(runtime) === true : false
}

export function setRuntimeEmergencyStopReplaying(runtime: object, active: boolean): void {
  replayingByRuntime.set(runtime, active)
}

/**
 * Authoritative fail-closed read of the global emergency stop switch.
 * Missing org DB (`ENOENT`) returns not-stopped; ANY read or store error returns `{ stopped: true, unreadable: true }`.
 */
export async function readRuntimeEmergencyStopState(
  runtime: RuntimeEmergencyStopDeps | null | undefined
): Promise<AutomationEmergencyStopState> {
  if (!runtime) {
    return defaultNotStoppedEmergencyState()
  }
  const reader = runtime.pelagoOrg?.automationGuards?.readEmergencyStop
  if (!reader) {
    return cachedStateByRuntime.get(runtime) ?? defaultNotStoppedEmergencyState()
  }
  try {
    const state = await reader()
    cachedStateByRuntime.set(runtime, state)
    return state
  } catch (error: unknown) {
    const failed = unreadableEmergencyState(error)
    cachedStateByRuntime.set(runtime, failed)
    return failed
  }
}

export async function isRuntimeEmergencyStopped(
  runtime: RuntimeEmergencyStopDeps | null | undefined
): Promise<boolean> {
  return (await readRuntimeEmergencyStopState(runtime)).stopped
}

export type CollectedHeldEmergencyWork = {
  deferredRows: PelagoDeferredAutomationEventRecord[]
  overdueOnceAutomations: Automation[]
  heldItems: EmergencyStopHeldItemSummary[]
  heldEventsCount: number
  heldOnceCount: number
  heldCount: number
}

function parseDeferredRowSummary(
  row: PelagoDeferredAutomationEventRecord,
  automationById: ReadonlyMap<string, Automation>
): EmergencyStopHeldItemSummary {
  if (row.reason === EMERGENCY_STOP_ZTC_EVENT_REASON) {
    let title = 'Event rule'
    try {
      const parsed = JSON.parse(row.eventJson) as { ruleName?: string; envelope?: { type?: string } }
      title = parsed.ruleName || parsed.envelope?.type || title
    } catch {
      // Fallback title.
    }
    return { id: `deferred:${row.id}`, kind: 'ztc_event', title, occurredAt: row.enqueuedAt }
  }
  if (row.reason === EMERGENCY_STOP_ONCE_REASON) {
    const auto = automationById.get(row.automationId)
    let title = auto?.name ?? row.automationId
    try {
      const parsed = JSON.parse(row.eventJson) as { automationName?: string }
      if (!auto && parsed.automationName) {
        title = parsed.automationName
      }
    } catch {
      // Fallback title.
    }
    return { id: `deferred:${row.id}`, kind: 'once', title, occurredAt: row.enqueuedAt }
  }
  const auto = automationById.get(row.automationId)
  return {
    id: `deferred:${row.id}`,
    kind: 'event',
    title: auto?.name ?? row.automationId,
    occurredAt: row.enqueuedAt
  }
}

/** Inventories every event, event-rule match, and one-shot reminder held while stopped. */
export async function collectEmergencyStopHeldWork(
  runtime: RuntimeEmergencyStopDeps,
  now = Date.now()
): Promise<CollectedHeldEmergencyWork> {
  const automations = (() => {
    try {
      return runtime.listAutomations?.() ?? []
    } catch {
      return []
    }
  })()
  const automationById = new Map(automations.map((a) => [a.id, a]))
  const deferredRows = runtime.pelagoOrg?.automationGuards?.listPendingDeferredEventsByReasonPrefix
    ? await runtime.pelagoOrg.automationGuards
        .listPendingDeferredEventsByReasonPrefix(EMERGENCY_STOP_DEFERRED_REASON_PREFIX)
        .catch(() => [])
    : []

  const activeDeferredRows: PelagoDeferredAutomationEventRecord[] = []
  const onceSeenAutomationIds = new Set<string>()
  const heldItems: EmergencyStopHeldItemSummary[] = []
  let heldEventsCount = 0
  let heldOnceCount = 0

  for (const row of deferredRows) {
    if (row.reason === EMERGENCY_STOP_ONCE_REASON) {
      const auto = automationById.get(row.automationId)
      if (!auto || !auto.enabled || !auto.once) {
        continue
      }
      const runs = runtime.listAutomationRuns?.(auto.id) ?? []
      if (onceClaimed(runs)) {
        continue
      }
      onceSeenAutomationIds.add(auto.id)
      activeDeferredRows.push(row)
      heldItems.push(parseDeferredRowSummary(row, automationById))
      heldOnceCount += 1
      continue
    }
    if (row.reason !== EMERGENCY_STOP_ZTC_EVENT_REASON) {
      const auto = automationById.get(row.automationId)
      if (!auto?.enabled) {
        continue
      }
    }
    activeDeferredRows.push(row)
    heldItems.push(parseDeferredRowSummary(row, automationById))
    heldEventsCount += 1
  }

  // Also include enabled one-shot reminders whose deadline passed while stopped even if no tick ran yet.
  const overdueOnceAutomations: Automation[] = []
  for (const auto of automations) {
    if (!auto.enabled || !auto.once || onceSeenAutomationIds.has(auto.id)) {
      continue
    }
    const dueAt = onceDueAt(auto)
    if (dueAt === null || dueAt > now) {
      continue
    }
    const runs = runtime.listAutomationRuns?.(auto.id) ?? []
    if (onceClaimed(runs)) {
      continue
    }
    overdueOnceAutomations.push(auto)
    heldItems.push({
      id: `once:${auto.id}`,
      kind: 'once',
      title: auto.name,
      occurredAt: dueAt
    })
    heldOnceCount += 1
  }

  heldItems.sort((a, b) => a.occurredAt - b.occurredAt || (a.id < b.id ? -1 : 1))
  return {
    deferredRows: activeDeferredRows,
    overdueOnceAutomations,
    heldItems,
    heldEventsCount,
    heldOnceCount,
    heldCount: heldItems.length
  }
}

export async function getRuntimeEmergencyStopStatus(
  runtime: RuntimeEmergencyStopDeps,
  now = Date.now()
): Promise<AutomationEmergencyStopStatusResponse> {
  const [state, held] = await Promise.all([
    readRuntimeEmergencyStopState(runtime),
    collectEmergencyStopHeldWork(runtime, now)
  ])
  return {
    ...state,
    heldCount: held.heldCount,
    heldEventsCount: held.heldEventsCount,
    heldOnceCount: held.heldOnceCount,
    heldItems: held.heldItems.slice(0, 50),
    replayingHeld: !state.stopped && (state.replayingHeld === true || isRuntimeEmergencyStopReplaying(runtime))
  }
}

/** Plain employees and managers only see whether automatic runs are stopped and since when; held titles stay with owner & Chief. */
export function redactEmergencyStopStatusForCaller(
  status: AutomationEmergencyStopStatusResponse,
  callerBot: Bot | null | undefined
): AutomationEmergencyStopStatusResponse {
  if (!callerBot || callerBot.org?.role === 'chief') {
    return status
  }
  return {
    ...status,
    stoppedByKind: null,
    stoppedByBotId: null,
    stoppedByName: null,
    reason: null,
    heldCount: 0,
    heldEventsCount: 0,
    heldOnceCount: 0,
    heldItems: []
  }
}
