// Combat-proven Company & Department memory auto-distiller with governed suggestion queue & anti-spam dedup.
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { findChiefBot } from '../../../shared/ztc-bots/pelago-org-tree'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { readZtcSharedSnapshot } from '../ztc-shared/ztc-shared-bot-store'
import {
  buildConsolidationPrompts,
  parseCombatMemoryCandidatesStrict,
  type CombatMemoryConsolidationResult
} from './pelago-combat-memory-dedup'
import { persistDedupedCombatMemoryProposals } from './pelago-combat-memory-proposals'
import {
  invokeCombatMemoryDistiller,
  resolvePolicyGatedConsolidationRoute
} from './pelago-combat-memory-routing'
import { collectCombatMemoryCorpus } from './pelago-combat-memory-sources'
import { readPelagoDepartmentMemory } from './pelago-department-memory'

export {
  extractProposalMemoryText,
  isDuplicateMemoryFact,
  parseCombatMemoryCandidatesJson,
  type CombatMemoryCandidate,
  type CombatMemoryConsolidationResult
} from './pelago-combat-memory-dedup'

const NIGHTLY_MIN_INTERVAL_MS = 20 * 60 * 60 * 1000
const NIGHTLY_FAILURE_BACKOFF_MS = 3 * 60 * 60 * 1000
const DEFAULT_LOOKBACK_MS = 48 * 60 * 60 * 1000

type PersistedConsolidationState = {
  lastRunAt: number
  lastAutoRunAt: number
  lastAutoAttemptAt?: number
}

const inFlightManualByRuntime = new WeakMap<object, Promise<CombatMemoryConsolidationResult>>()
const inFlightNightlyByRuntime = new WeakMap<object, Promise<CombatMemoryConsolidationResult>>()
const lastNightlyCheckByRuntime = new WeakMap<object, { nextAllowedAt: number }>()

function stateFilePath(): string {
  const base = hasAppEnvironment()
    ? getProfileUserDataPath()
    : join(tmpdir(), 'pelago-combat-memory-test')
  return join(base, 'pelago-memory-consolidation-state.json')
}

async function readConsolidationState(): Promise<PersistedConsolidationState> {
  try {
    const raw = await readFile(stateFilePath(), 'utf8')
    const parsed = JSON.parse(raw) as Partial<PersistedConsolidationState>
    return {
      lastRunAt:
        typeof parsed.lastRunAt === 'number' && Number.isFinite(parsed.lastRunAt)
          ? parsed.lastRunAt
          : 0,
      lastAutoRunAt:
        typeof parsed.lastAutoRunAt === 'number' && Number.isFinite(parsed.lastAutoRunAt)
          ? parsed.lastAutoRunAt
          : 0,
      lastAutoAttemptAt:
        typeof parsed.lastAutoAttemptAt === 'number' && Number.isFinite(parsed.lastAutoAttemptAt)
          ? parsed.lastAutoAttemptAt
          : 0
    }
  } catch {
    return { lastRunAt: 0, lastAutoRunAt: 0, lastAutoAttemptAt: 0 }
  }
}

async function writeConsolidationState(next: PersistedConsolidationState): Promise<void> {
  const file = stateFilePath()
  await mkdir(dirname(file), { recursive: true })
  const tmpFile = `${file}.${randomUUID().slice(0, 8)}.tmp`
  await writeFile(tmpFile, JSON.stringify(next, null, 2), 'utf8')
  await rename(tmpFile, file)
}

/** Runs Combat Memory Distillation (manual or nightly), creating deduplicated governed suggestions. */
export async function runCombatMemoryConsolidation(
  runtime: OrcaRuntimeService,
  options: {
    mode: 'manual' | 'nightly'
    lookbackMs?: number
    locale?: 'zh' | 'zh-Hant' | 'en'
  }
): Promise<CombatMemoryConsolidationResult> {
  const bucket = options.mode === 'nightly' ? inFlightNightlyByRuntime : inFlightManualByRuntime
  const existing = bucket.get(runtime)
  if (existing) {
    return existing
  }
  const priorOther =
    options.mode === 'manual'
      ? inFlightNightlyByRuntime.get(runtime)
      : inFlightManualByRuntime.get(runtime)
  const job = (async () => {
    if (priorOther) {
      await priorOther.catch(() => undefined)
    }
    return executeCombatMemoryConsolidation(runtime, options)
  })().finally(() => {
    if (bucket.get(runtime) === job) {
      bucket.delete(runtime)
    }
  })
  bucket.set(runtime, job)
  return job
}

async function executeCombatMemoryConsolidation(
  runtime: OrcaRuntimeService,
  options: {
    mode: 'manual' | 'nightly'
    lookbackMs?: number
    locale?: 'zh' | 'zh-Hant' | 'en'
  }
): Promise<CombatMemoryConsolidationResult> {
  const now = Date.now()
  const state = await readConsolidationState()
  const lookback = options.lookbackMs ?? DEFAULT_LOOKBACK_MS
  const sinceMs = Math.max(
    now - lookback,
    state.lastRunAt > 0 && options.mode === 'nightly' ? state.lastRunAt - 60_000 : now - lookback
  )

  const recordNightlySkip = async (backoffMs: number) => {
    if (options.mode !== 'nightly') {
      return
    }
    lastNightlyCheckByRuntime.set(runtime, { nextAllowedAt: now + backoffMs })
    await writeConsolidationState({
      lastRunAt: state.lastRunAt,
      lastAutoRunAt: backoffMs >= NIGHTLY_MIN_INTERVAL_MS ? now : state.lastAutoRunAt,
      lastAutoAttemptAt: now
    }).catch(() => undefined)
  }

  const corpus = await collectCombatMemoryCorpus(runtime, sinceMs)
  if (corpus.snippets.length === 0) {
    await recordNightlySkip(NIGHTLY_MIN_INTERVAL_MS)
    return {
      ok: true,
      skippedReason: 'no_signals',
      sourceCounts: corpus.counts,
      createdProposals: [],
      deduplicatedCount: 0,
      lastRunAt: state.lastRunAt
    }
  }

  const bots = runtime.bots.enabled() ? runtime.bots.list() : []
  const anyChief = findChiefBot(bots, { activeOnly: false })
  if (anyChief && anyChief.paused) {
    await recordNightlySkip(NIGHTLY_MIN_INTERVAL_MS)
    return {
      ok: false,
      skippedReason: 'chief_paused',
      sourceCounts: corpus.counts,
      createdProposals: [],
      deduplicatedCount: 0,
      lastRunAt: state.lastRunAt
    }
  }
  const authorBot = anyChief ?? bots.find((b) => !b.paused) ?? null
  const route = await resolvePolicyGatedConsolidationRoute(runtime, authorBot)
  if (!route.ok) {
    await recordNightlySkip(NIGHTLY_MIN_INTERVAL_MS)
    return {
      ok: false,
      skippedReason: route.reason,
      sourceCounts: corpus.counts,
      createdProposals: [],
      deduplicatedCount: 0,
      lastRunAt: state.lastRunAt
    }
  }

  const [sharedSnap, pendingProposals, rejectedProposals] = await Promise.all([
    readZtcSharedSnapshot().catch(() => ({ memory: '' })),
    runtime.pelagoOrg.listProposals('pending', 100).catch(() => []),
    runtime.pelagoOrg.listProposals('rejected', 150).catch(() => [])
  ])
  const deptMemoryPreviews = new Map<string, string>()
  for (const dept of corpus.departments) {
    const text = await readPelagoDepartmentMemory(dept.deptId).catch(() => '')
    if (text.trim()) {
      deptMemoryPreviews.set(dept.deptId, text)
    }
  }

  const { systemPrompt, userPrompt } = buildConsolidationPrompts({
    corpus,
    existingSharedMemory: sharedSnap.memory,
    deptMemoryPreviews,
    locale: options.locale ?? 'zh'
  })

  let rawReply = ''
  try {
    rawReply = await invokeCombatMemoryDistiller({
      runtime,
      authorBot,
      route,
      systemPrompt,
      userPrompt
    })
  } catch {
    await recordNightlySkip(NIGHTLY_FAILURE_BACKOFF_MS)
    return {
      ok: false,
      skippedReason: 'model_failed',
      sourceCounts: corpus.counts,
      createdProposals: [],
      deduplicatedCount: 0,
      lastRunAt: state.lastRunAt
    }
  }

  const parsedResult = parseCombatMemoryCandidatesStrict(rawReply)
  if (!parsedResult.valid) {
    await recordNightlySkip(NIGHTLY_FAILURE_BACKOFF_MS)
    return {
      ok: false,
      skippedReason: 'model_failed',
      sourceCounts: corpus.counts,
      createdProposals: [],
      deduplicatedCount: 0,
      lastRunAt: state.lastRunAt
    }
  }

  const { createdProposals, deduplicatedCount } = await persistDedupedCombatMemoryProposals({
    runtime,
    now,
    mode: options.mode,
    authorBot,
    candidates: parsedResult.candidates,
    sharedMemoryText: sharedSnap.memory,
    deptMemoryPreviews,
    departments: corpus.departments,
    pendingProposals,
    rejectedProposals,
    secrets: corpus.secrets
  })

  if (options.mode === 'nightly') {
    lastNightlyCheckByRuntime.set(runtime, { nextAllowedAt: now + NIGHTLY_MIN_INTERVAL_MS })
  }
  await writeConsolidationState({
    lastRunAt: now,
    lastAutoRunAt: options.mode === 'nightly' ? now : state.lastAutoRunAt,
    lastAutoAttemptAt: options.mode === 'nightly' ? now : state.lastAutoAttemptAt
  }).catch(() => undefined)

  return {
    ok: true,
    sourceCounts: corpus.counts,
    createdProposals,
    deduplicatedCount,
    lastRunAt: now
  }
}

/** Cheap sync gate checked before calling `power.checkFullWake()` (avoids all-day macOS `pmset` polling). */
export function isNightlyCombatMemoryConsolidationDue(
  runtime: OrcaRuntimeService,
  now = Date.now()
): boolean {
  const hour = new Date(now).getHours()
  if (hour < 3 || hour >= 8 || inFlightNightlyByRuntime.has(runtime)) {
    return false
  }
  const cached = lastNightlyCheckByRuntime.get(runtime)
  return !(cached && now < cached.nextAllowedAt)
}

/** Triggered during the 3:00-8:00 AM nightly tidy-up window (at most once per 20h, silent on IM, backed off on errors). */
export async function maybeRunNightlyCombatMemoryConsolidation(
  runtime: OrcaRuntimeService,
  now = Date.now()
): Promise<void> {
  if (!isNightlyCombatMemoryConsolidationDue(runtime, now)) {
    return
  }
  const state = await readConsolidationState()
  if (now - state.lastAutoRunAt < NIGHTLY_MIN_INTERVAL_MS) {
    lastNightlyCheckByRuntime.set(runtime, {
      nextAllowedAt: state.lastAutoRunAt + NIGHTLY_MIN_INTERVAL_MS
    })
    return
  }
  if (state.lastAutoAttemptAt && now - state.lastAutoAttemptAt < NIGHTLY_FAILURE_BACKOFF_MS) {
    lastNightlyCheckByRuntime.set(runtime, {
      nextAllowedAt: state.lastAutoAttemptAt + NIGHTLY_FAILURE_BACKOFF_MS
    })
    return
  }
  const uiLang = runtime.requireStore?.().getSettings?.()?.uiLanguage
  const locale = uiLang === 'en' ? 'en' : uiLang === 'zh-Hant' ? 'zh-Hant' : 'zh'
  await runCombatMemoryConsolidation(runtime, { mode: 'nightly', locale }).catch(() => undefined)
}
