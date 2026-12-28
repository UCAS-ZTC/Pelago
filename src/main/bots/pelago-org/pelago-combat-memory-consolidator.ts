// Combat-proven Company & Department memory auto-distiller with 3D adaptive schedule & graceful fallback.
import {
  formatLocalCalendarDateKey,
  type PelagoCombatMemoryTriggerKind
} from '../../../shared/ztc-bots/pelago-operating-digest-schedule'
import { resolveActiveOrgOperatorBot } from '../../../shared/ztc-bots/pelago-org-tree'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { getRuntimeDesktopSurface } from '../../runtime/construction/runtime-desktop-surface'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { readZtcSharedSnapshot } from '../ztc-shared/ztc-shared-bot-store'
import { readZtcSharedDefaults } from '../ztc-shared/ztc-shared-defaults-and-skills'
import {
  buildConsolidationPrompts,
  COMBAT_MEMORY_BIDI_RE,
  parseCombatMemoryCandidatesStrict,
  type CombatMemoryConsolidationResult
} from './pelago-combat-memory-dedup'
import { persistDedupedCombatMemoryProposals } from './pelago-combat-memory-proposals'
import {
  invokeCombatMemoryDistiller,
  resolvePolicyGatedConsolidationRoute
} from './pelago-combat-memory-routing'
import {
  COMBAT_MEMORY_FAILURE_BACKOFF_MS,
  COMBAT_MEMORY_NIGHTLY_MIN_INTERVAL_MS,
  COMPANY_CHARTER_RUNNER_SENTINEL,
  evaluateCombatMemoryAutoEligibility,
  getCombatMemoryConsolidationStatus,
  readConsolidationState,
  writeConsolidationState,
  type PersistedConsolidationState
} from './pelago-combat-memory-schedule'
import { collectCombatMemoryCorpus } from './pelago-combat-memory-sources'
import { readPelagoDepartmentMemory } from './pelago-department-memory'
import { resolveHostDigestLocale } from './pelago-operating-digest-labels'

export { getCombatMemoryConsolidationStatus }
export {
  extractProposalMemoryText,
  isDuplicateMemoryFact,
  parseCombatMemoryCandidatesJson,
  type CombatMemoryCandidate,
  type CombatMemoryConsolidationResult
} from './pelago-combat-memory-dedup'

const DEFAULT_LOOKBACK_MS = 48 * 60 * 60 * 1000
const PROCESS_BOOT_MS = Date.now()
const MAX_THROTTLE_HORIZON_MS = 25 * 60 * 60 * 1000

const inFlightManualByRuntime = new WeakMap<object, Promise<CombatMemoryConsolidationResult>>()
const inFlightAutoByRuntime = new WeakMap<object, Promise<CombatMemoryConsolidationResult>>()
const nextAutoCheckByRuntime = new WeakMap<object, number>()

export function resetCombatMemoryAutoThrottle(runtime: OrcaRuntimeService): void {
  nextAutoCheckByRuntime.delete(runtime)
}

function sanitizeRunnerLabel(botName: string | undefined, secrets: readonly string[]): string {
  if (!botName) { return COMPANY_CHARTER_RUNNER_SENTINEL }
  const clean = scrubDirectToolText(botName, secrets)
    .replace(COMBAT_MEMORY_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
  return clean || COMPANY_CHARTER_RUNNER_SENTINEL
}

/** Runs Combat Memory Distillation (manual, nightly, or daytime catch-up) with deduped governed suggestions. */
export async function runCombatMemoryConsolidation(
  runtime: OrcaRuntimeService,
  options: {
    mode: PelagoCombatMemoryTriggerKind
    lookbackMs?: number
    locale?: 'zh' | 'zh-Hant' | 'en'
    now?: number
    stateFilePath?: string
  }
): Promise<CombatMemoryConsolidationResult> {
  const isAuto = options.mode !== 'manual'
  const bucket = isAuto ? inFlightAutoByRuntime : inFlightManualByRuntime
  const existing = bucket.get(runtime)
  if (existing) { return existing }
  const priorOther = isAuto
    ? inFlightManualByRuntime.get(runtime)
    : inFlightAutoByRuntime.get(runtime)
  const job = (async () => {
    if (priorOther) { await priorOther.catch(() => undefined) }
    return executeCombatMemoryConsolidation(runtime, options)
  })().finally(() => {
    if (bucket.get(runtime) === job) { bucket.delete(runtime) }
  })
  bucket.set(runtime, job)
  return job
}

async function executeCombatMemoryConsolidation(
  runtime: OrcaRuntimeService,
  options: {
    mode: PelagoCombatMemoryTriggerKind
    lookbackMs?: number
    locale?: 'zh' | 'zh-Hant' | 'en'
    now?: number
    stateFilePath?: string
  }
): Promise<CombatMemoryConsolidationResult> {
  const now = options.now ?? Date.now()
  const isAuto = options.mode !== 'manual'
  const todayKey = formatLocalCalendarDateKey(now)
  const state = await readConsolidationState(options.stateFilePath)
  const lookback = options.lookbackMs ?? DEFAULT_LOOKBACK_MS
  const clampedLastRun = Math.min(state.lastRunAt, now)
  const sinceMs = Math.max(
    now - lookback,
    clampedLastRun > 0 && isAuto ? clampedLastRun - 60_000 : now - lookback
  )

  // Soft-attempt skips (`no_signals`, `budget_locked`, `no_model`, `all_paused`, `model_failed`) NEVER lock out
  // the rest of the calendar day; they only apply a 3h retry backoff so real work later in the day still distills.
  const recordSoftAttempt = async (outcome: string, runnerLabel: string | null) => {
    if (!isAuto) { return }
    nextAutoCheckByRuntime.set(runtime, now + COMBAT_MEMORY_FAILURE_BACKOFF_MS)
    const nextState: PersistedConsolidationState = {
      ...state,
      lastAutoAttemptAt: now,
      lastTriggerKind: options.mode,
      lastOutcome: outcome,
      lastRunnerLabel: runnerLabel
    }
    await writeConsolidationState(nextState, options.stateFilePath).catch(() => undefined)
  }

  const corpus = await collectCombatMemoryCorpus(runtime, sinceMs)
  if (corpus.snippets.length === 0) {
    await recordSoftAttempt('no_signals', null)
    return {
      ok: true, skippedReason: 'no_signals', sourceCounts: corpus.counts,
      createdProposals: [], deduplicatedCount: 0, lastRunAt: state.lastRunAt
    }
  }

  // Graceful fallback: active Chief -> active Dept Head/Lead -> active Employee -> Charter (ONLY if 0 bots exist).
  // Refuse AI execution whenever bots exist and ALL of them are paused.
  const bots = runtime.bots.enabled() ? runtime.bots.list() : []
  const resolved = resolveActiveOrgOperatorBot(bots, corpus.departments)
  if (resolved.roleKind === 'all_paused') {
    await recordSoftAttempt('chief_paused', null)
    return {
      ok: false, skippedReason: 'chief_paused', sourceCounts: corpus.counts,
      createdProposals: [], deduplicatedCount: 0, lastRunAt: state.lastRunAt
    }
  }
  const authorBot = resolved.bot
  const runnerLabel = sanitizeRunnerLabel(authorBot?.name, corpus.secrets)
  const route = await resolvePolicyGatedConsolidationRoute(runtime, authorBot)
  if (!route.ok) {
    await recordSoftAttempt(route.reason, runnerLabel)
    return {
      ok: false, skippedReason: route.reason, sourceCounts: corpus.counts,
      createdProposals: [], deduplicatedCount: 0, lastRunAt: state.lastRunAt
    }
  }

  const [sharedSnap, pendingProposals, rejectedProposals, approvedProposals] = await Promise.all([
    readZtcSharedSnapshot().catch(() => ({ memory: '' })),
    runtime.pelagoOrg.listProposals('pending', 100).catch(() => []),
    runtime.pelagoOrg.listProposals('rejected', 150).catch(() => []),
    runtime.pelagoOrg.listProposals('approved', 150).catch(() => [])
  ])
  const deptMemoryPreviews = new Map<string, string>()
  for (const dept of corpus.departments) {
    const text = await readPelagoDepartmentMemory(dept.deptId).catch(() => '')
    if (text.trim()) { deptMemoryPreviews.set(dept.deptId, text) }
  }

  const { systemPrompt, userPrompt } = buildConsolidationPrompts({
    corpus,
    existingSharedMemory: sharedSnap.memory,
    deptMemoryPreviews,
    locale: options.locale ?? resolveHostDigestLocale(runtime)
  })

  let rawReply = ''
  try {
    rawReply = await invokeCombatMemoryDistiller({ runtime, authorBot, route, systemPrompt, userPrompt })
  } catch {
    await recordSoftAttempt('model_failed', runnerLabel)
    return {
      ok: false, skippedReason: 'model_failed', sourceCounts: corpus.counts,
      createdProposals: [], deduplicatedCount: 0, lastRunAt: state.lastRunAt
    }
  }

  const parsedResult = parseCombatMemoryCandidatesStrict(rawReply)
  if (!parsedResult.valid) {
    await recordSoftAttempt('model_failed', runnerLabel)
    return {
      ok: false, skippedReason: 'model_failed', sourceCounts: corpus.counts,
      createdProposals: [], deduplicatedCount: 0, lastRunAt: state.lastRunAt
    }
  }

  const { createdProposals, noteCount, deduplicatedCount } = await persistDedupedCombatMemoryProposals({
    runtime, now, mode: options.mode, authorBot,
    candidates: parsedResult.candidates,
    sharedMemoryText: sharedSnap.memory,
    deptMemoryPreviews,
    departments: corpus.departments,
    pendingProposals,
    rejectedProposals,
    approvedProposals,
    secrets: corpus.secrets
  })

  if (isAuto) {
    nextAutoCheckByRuntime.set(runtime, now + COMBAT_MEMORY_NIGHTLY_MIN_INTERVAL_MS)
  }
  await writeConsolidationState(
    {
      lastRunAt: now,
      lastAutoRunAt: isAuto ? now : state.lastAutoRunAt,
      lastAutoAttemptAt: isAuto ? now : state.lastAutoAttemptAt,
      lastAutoDateKey: isAuto ? todayKey : state.lastAutoDateKey,
      lastTriggerKind: options.mode,
      lastOutcome: createdProposals.length > 0 ? 'created' : 'up_to_date',
      lastRunnerLabel: runnerLabel,
      lastCreatedCount: noteCount
    },
    options.stateFilePath
  ).catch(() => undefined)

  return { ok: true, sourceCounts: corpus.counts, createdProposals, deduplicatedCount, lastRunAt: now }
}

/** Adaptive 3D auto-distillation check returning exact `nextCheckAt` for zero-polling scheduler arming. */
export async function maybeRunAdaptiveCombatMemoryConsolidation(
  runtime: OrcaRuntimeService,
  opts?: {
    now?: number
    processStartedAt?: number
    systemIdleSeconds?: number | null
    stateFilePath?: string
  }
): Promise<{
  ran: boolean
  reason?: string
  triggerKind?: 'nightly' | 'daytime_catchup'
  nextCheckAt: number
}> {
  const now = opts?.now ?? Date.now()
  const cachedNext = nextAutoCheckByRuntime.get(runtime)
  if (cachedNext && now < cachedNext && cachedNext - now <= MAX_THROTTLE_HORIZON_MS) {
    return { ran: false, reason: 'throttled', nextCheckAt: cachedNext }
  }
  const [defaults, state] = await Promise.all([
    readZtcSharedDefaults().catch(() => null),
    readConsolidationState(opts?.stateFilePath)
  ])
  const idleSeconds =
    opts?.systemIdleSeconds !== undefined
      ? opts.systemIdleSeconds
      : (getRuntimeDesktopSurface().getSystemIdleTimeSeconds?.() ?? null)
  const check = evaluateCombatMemoryAutoEligibility({
    now,
    state,
    autoEnabled: defaults?.combatMemoryAutoEnabled !== false,
    daytimeCatchup: defaults?.combatMemoryDaytimeCatchup !== false,
    processStartedAt: opts?.processStartedAt ?? PROCESS_BOOT_MS,
    systemIdleSeconds: idleSeconds,
    inFlight: inFlightAutoByRuntime.has(runtime)
  })
  if (!check.due) {
    nextAutoCheckByRuntime.set(runtime, check.nextCheckAt)
    return { ran: false, reason: check.reason, nextCheckAt: check.nextCheckAt }
  }
  await runCombatMemoryConsolidation(runtime, {
    mode: check.triggerKind,
    locale: resolveHostDigestLocale(runtime),
    now,
    stateFilePath: opts?.stateFilePath
  }).catch(() => undefined)
  return {
    ran: true,
    triggerKind: check.triggerKind,
    nextCheckAt: nextAutoCheckByRuntime.get(runtime) ?? now + COMBAT_MEMORY_FAILURE_BACKOFF_MS
  }
}

export function isNightlyCombatMemoryConsolidationDue(
  runtime: OrcaRuntimeService,
  now = Date.now()
): boolean {
  const hour = new Date(now).getHours()
  if (hour < 3 || hour >= 8 || inFlightAutoByRuntime.has(runtime)) { return false }
  const next = nextAutoCheckByRuntime.get(runtime)
  return !(next && now < next && next - now <= MAX_THROTTLE_HORIZON_MS)
}

export async function maybeRunNightlyCombatMemoryConsolidation(
  runtime: OrcaRuntimeService,
  now = Date.now()
): Promise<void> {
  if (!isNightlyCombatMemoryConsolidationDue(runtime, now)) { return }
  await maybeRunAdaptiveCombatMemoryConsolidation(runtime, { now })
}
