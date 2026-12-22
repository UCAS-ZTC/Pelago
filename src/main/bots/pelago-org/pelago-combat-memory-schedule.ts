// 3D adaptive scheduler eligibility (nightly + daytime idle catch-up) & durable atomic state persistence.
import { mkdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import {
  formatLocalCalendarDateKey,
  type PelagoCombatMemoryStatusResponse,
  type PelagoCombatMemoryTriggerKind
} from '../../../shared/ztc-bots/pelago-operating-digest-schedule'
import { durableWriteTempPath, writeFileDurable } from '../../filesystem/durable-file-write'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import { readZtcSharedDefaults } from '../ztc-shared/ztc-shared-defaults-and-skills'

export const COMBAT_MEMORY_NIGHTLY_MIN_INTERVAL_MS = 20 * 60 * 60 * 1000
export const COMBAT_MEMORY_DAYTIME_CATCHUP_INTERVAL_MS = 24 * 60 * 60 * 1000
export const COMBAT_MEMORY_FAILURE_BACKOFF_MS = 3 * 60 * 60 * 1000
export const COMBAT_MEMORY_STARTUP_SETTLE_MS = 3 * 60 * 1000
export const COMBAT_MEMORY_IDLE_THRESHOLD_SECONDS = 120
export const COMPANY_CHARTER_RUNNER_SENTINEL = '__company_charter__'

export type PersistedConsolidationState = {
  lastRunAt: number
  lastAutoRunAt: number
  lastAutoAttemptAt: number
  lastAutoDateKey: string | null
  lastTriggerKind: PelagoCombatMemoryTriggerKind | null
  lastOutcome: string | null
  lastRunnerLabel: string | null
  lastCreatedCount: number
}

export const EMPTY_CONSOLIDATION_STATE: PersistedConsolidationState = {
  lastRunAt: 0,
  lastAutoRunAt: 0,
  lastAutoAttemptAt: 0,
  lastAutoDateKey: null,
  lastTriggerKind: null,
  lastOutcome: null,
  lastRunnerLabel: null,
  lastCreatedCount: 0
}

const VALID_TRIGGERS = new Set<string>(['manual', 'nightly', 'daytime_catchup'])

export function consolidationStateFilePath(): string {
  const base = hasAppEnvironment()
    ? getProfileUserDataPath()
    : join(tmpdir(), 'pelago-combat-memory-test')
  return join(base, 'pelago-memory-consolidation-state.json')
}

export async function readConsolidationState(
  filePath = consolidationStateFilePath()
): Promise<PersistedConsolidationState> {
  try {
    const raw = await readFile(filePath, 'utf8')
    const parsed = JSON.parse(raw) as Partial<PersistedConsolidationState>
    const finiteNum = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0)
    const strOrNull = (v: unknown, max = 80) =>
      typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null
    return {
      lastRunAt: finiteNum(parsed.lastRunAt),
      lastAutoRunAt: finiteNum(parsed.lastAutoRunAt),
      lastAutoAttemptAt: finiteNum(parsed.lastAutoAttemptAt),
      lastAutoDateKey:
        typeof parsed.lastAutoDateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.lastAutoDateKey)
          ? parsed.lastAutoDateKey
          : null,
      lastTriggerKind:
        typeof parsed.lastTriggerKind === 'string' && VALID_TRIGGERS.has(parsed.lastTriggerKind)
          ? (parsed.lastTriggerKind as PelagoCombatMemoryTriggerKind)
          : null,
      lastOutcome: strOrNull(parsed.lastOutcome, 40),
      lastRunnerLabel: strOrNull(parsed.lastRunnerLabel, 80),
      lastCreatedCount: Math.floor(finiteNum(parsed.lastCreatedCount))
    }
  } catch {
    return { ...EMPTY_CONSOLIDATION_STATE }
  }
}

export async function writeConsolidationState(
  next: PersistedConsolidationState,
  filePath = consolidationStateFilePath()
): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true })
  await writeFileDurable(
    durableWriteTempPath(filePath, 'pelago-combat-memory'),
    filePath,
    `${JSON.stringify(next, null, 2)}\n`,
    0o600
  )
}

export type CombatMemoryAutoEligibility =
  | { due: true; triggerKind: 'nightly' | 'daytime_catchup'; todayKey: string }
  | { due: false; reason: string; nextCheckAt: number }

function nextNightlyWindowStartMs(now: number): number {
  const d = new Date(now)
  const target = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 3, 5, 0, 0)
  if (target.getTime() <= now) {
    target.setDate(target.getDate() + 1)
  }
  return target.getTime()
}

/**
 * Pure 3-dimensional adaptive schedule check (DST & backward-clock-skew resilient):
 * 1. Nightly quiet window (03:00–07:59 local): runs silently when machine is awake overnight.
 * 2. Daytime wake/idle catch-up: when overnight window was missed, runs once after startup settles (>=3m)
 *    and system is idle (>=120s on desktop) if >=24h elapsed since last completed auto run.
 */
export function evaluateCombatMemoryAutoEligibility(input: {
  now: number
  state: PersistedConsolidationState
  autoEnabled: boolean
  daytimeCatchup: boolean
  processStartedAt: number
  systemIdleSeconds: number | null
  inFlight: boolean
}): CombatMemoryAutoEligibility {
  const { now, state, autoEnabled, daytimeCatchup, processStartedAt, systemIdleSeconds, inFlight } = input
  if (!autoEnabled) {
    return { due: false, reason: 'disabled', nextCheckAt: now + 6 * 3_600_000 }
  }
  if (inFlight) {
    return { due: false, reason: 'in_flight', nextCheckAt: now + 60_000 }
  }
  const todayKey = formatLocalCalendarDateKey(now)
  if (state.lastAutoDateKey === todayKey) {
    const nextDay = new Date(now)
    nextDay.setHours(24, 5, 0, 0)
    return { due: false, reason: 'already_ran_today', nextCheckAt: nextDay.getTime() }
  }
  const sinceLastAuto = now - state.lastAutoRunAt
  if (state.lastAutoRunAt > 0 && sinceLastAuto >= 0 && sinceLastAuto < COMBAT_MEMORY_NIGHTLY_MIN_INTERVAL_MS) {
    return {
      due: false,
      reason: 'min_interval',
      nextCheckAt: state.lastAutoRunAt + COMBAT_MEMORY_NIGHTLY_MIN_INTERVAL_MS
    }
  }
  const sinceLastAttempt = now - state.lastAutoAttemptAt
  if (state.lastAutoAttemptAt > 0 && sinceLastAttempt >= 0 && sinceLastAttempt < COMBAT_MEMORY_FAILURE_BACKOFF_MS) {
    return {
      due: false,
      reason: 'failure_backoff',
      nextCheckAt: state.lastAutoAttemptAt + COMBAT_MEMORY_FAILURE_BACKOFF_MS
    }
  }

  const hour = new Date(now).getHours()
  if (hour >= 3 && hour < 8) {
    return { due: true, triggerKind: 'nightly', todayKey }
  }
  if (!daytimeCatchup) {
    return { due: false, reason: 'outside_nightly_window', nextCheckAt: nextNightlyWindowStartMs(now) }
  }
  if (state.lastAutoRunAt > 0 && sinceLastAuto >= 0 && sinceLastAuto < COMBAT_MEMORY_DAYTIME_CATCHUP_INTERVAL_MS) {
    return {
      due: false,
      reason: 'catchup_24h_not_elapsed',
      nextCheckAt: state.lastAutoRunAt + COMBAT_MEMORY_DAYTIME_CATCHUP_INTERVAL_MS
    }
  }
  const uptimeMs = now - processStartedAt
  if (uptimeMs >= 0 && uptimeMs < COMBAT_MEMORY_STARTUP_SETTLE_MS) {
    return {
      due: false,
      reason: 'startup_settling',
      nextCheckAt: processStartedAt + COMBAT_MEMORY_STARTUP_SETTLE_MS
    }
  }
  if (systemIdleSeconds !== null && systemIdleSeconds < COMBAT_MEMORY_IDLE_THRESHOLD_SECONDS) {
    const remainingMs = (COMBAT_MEMORY_IDLE_THRESHOLD_SECONDS - systemIdleSeconds) * 1000
    return {
      due: false,
      reason: 'user_active',
      nextCheckAt: now + Math.max(30_000, Math.min(180_000, remainingMs))
    }
  }
  return { due: true, triggerKind: 'daytime_catchup', todayKey }
}

/** Reads persisted Combat Memory Distillation settings and last execution telemetry for Shared Brain UI. */
export async function getCombatMemoryConsolidationStatus(
  filePath?: string
): Promise<PelagoCombatMemoryStatusResponse> {
  const [defaults, state] = await Promise.all([
    readZtcSharedDefaults().catch(() => null),
    readConsolidationState(filePath)
  ])
  return {
    autoEnabled: defaults?.combatMemoryAutoEnabled !== false,
    daytimeCatchup: defaults?.combatMemoryDaytimeCatchup !== false,
    lastRunAt: state.lastRunAt,
    lastAutoRunAt: state.lastAutoRunAt,
    lastAutoDateKey: state.lastAutoDateKey,
    lastTriggerKind: state.lastTriggerKind,
    lastOutcome: state.lastOutcome,
    lastRunnerLabel: state.lastRunnerLabel,
    lastCreatedCount: state.lastCreatedCount
  }
}
