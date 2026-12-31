// `employee_readiness` category for Pelago self-check: program installed, signed in, model availability, usable keys.
// Zero model requests; temporary cooldowns/rate-limits count as OK; same root cause merges into one finding across employees.
import { tuiAgentDisplayName } from '../../../shared/agent-launch/catalog/tui-agent-display-names'
import type { RateLimitState } from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { Bot, BotAgent } from '../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import type { ModelFabricSelectionRef } from '../../../shared/model-fabric/model-fabric-identifiers'
import {
  isModelExplicitlyDisabledOnProvider,
  isModelFabricProviderAuthReady,
  isModelFabricRouteGroupRunnable
} from '../../../shared/model-fabric/model-fabric-readiness'
import {
  PELAGO_ROUTE_GROUP_PROVIDER_ID,
  type ModelFabricProvider
} from '../../../shared/model-fabric/model-fabric-schemas'
import type {
  PelagoRestartCheckFinding,
  PelagoRestartCheckUncheckedPart
} from '../../../shared/ztc-bots/pelago-restart-check-contract'
import type { ProvidersListSnapshot } from '../../model-fabric/model-fabric-provider-store'
import {
  parsePelagoDirectModelOptionId,
  readHostGlobalDefaultModelFabric
} from '../../pelago-direct/pelago-direct-model-catalog'
import {
  defaultCheckAgentSignIn,
  type EmployeeSignInVerdict
} from './pelago-restart-check-employee-signin'
import { evaluateModelRoutingSelection } from './pelago-restart-check-model-validation'
import { restartCheckFingerprint, sanitizeRestartCheckText } from './pelago-restart-check-sanitize'

export { defaultCheckAgentSignIn, type EmployeeSignInVerdict }

export type EmployeeReadinessCheckDeps = {
  detectInstalledAgents: (signal: AbortSignal) => Promise<readonly string[] | null>
  readRateLimitState: () => Promise<RateLimitState | null>
  checkAgentSignIn?: (
    agent: BotAgent,
    rateState: RateLimitState | null,
    signal: AbortSignal
  ) => Promise<EmployeeSignInVerdict>
  countUsableProviderKeys: (providerId: string) => Promise<number | null>
  readGlobalDefaultModelFabric?: () => ModelFabricSelectionRef | null
}

type KeyUsabilityState = 'ok' | 'broken' | 'unchecked'

async function checkProviderHasUsableKey(
  provider: ModelFabricProvider,
  deps: Pick<EmployeeReadinessCheckDeps, 'countUsableProviderKeys'>,
  usableCache: Map<string, number | null>
): Promise<KeyUsabilityState> {
  // Temporary cooldowns and near-full rate limits are NOT broken: only missing/disabled/invalid keys fail.
  if (provider.authHeaderMode === 'none') {
    return 'ok'
  }
  if (!isModelFabricProviderAuthReady(provider)) {
    return 'broken'
  }
  let count = usableCache.get(provider.id)
  if (count === undefined) {
    count = await deps.countUsableProviderKeys(provider.id).catch(() => null)
    usableCache.set(provider.id, count)
  }
  if (count === null) {
    return 'unchecked'
  }
  return count > 0 ? 'ok' : 'broken'
}

function effectiveFabricSelectionForBot(
  bot: Bot,
  globalDefault: ModelFabricSelectionRef | null
): ModelFabricSelectionRef | null {
  if (bot.modelFabric?.providerId && bot.modelFabric?.modelId) {
    return bot.modelFabric
  }
  const fromLaunch =
    bot.agent === 'pelago-direct' ? parsePelagoDirectModelOptionId(bot.launch?.model) : null
  return fromLaunch ?? (bot.agent === 'pelago-direct' ? globalDefault : null)
}

type MergedBucket = {
  label: string
  bots: { id: string; name: string }[]
}

function pushBucket(map: Map<string, MergedBucket>, key: string, label: string, bot: Bot): void {
  const existing = map.get(key)
  const entry = { id: bot.id, name: sanitizeRestartCheckText(bot.name, 60) || bot.id }
  if (existing) {
    existing.bots.push(entry)
  } else {
    map.set(key, { label: sanitizeRestartCheckText(label, 60) || key, bots: [entry] })
  }
}

export async function collectEmployeeReadinessFindings(
  input: {
    bots: readonly Bot[] | null
    fabricSnap: ProvidersListSnapshot | null
    now: number
  },
  deps: EmployeeReadinessCheckDeps,
  signal: AbortSignal
): Promise<{
  findings: PelagoRestartCheckFinding[]
  uncheckedParts: PelagoRestartCheckUncheckedPart[]
}> {
  const { bots, fabricSnap, now } = input
  if (bots === null) {
    return { findings: [], uncheckedParts: [] }
  }
  const localActive = bots.filter((b) => !b.paused && b.hostId === LOCAL_EXECUTION_HOST_ID)
  if (localActive.length === 0) {
    return { findings: [], uncheckedParts: [] }
  }

  const needsCliDetect = localActive.some((b) => b.agent !== 'pelago-direct')
  const [installedRaw, rateState] = await Promise.all([
    needsCliDetect ? deps.detectInstalledAgents(signal).catch(() => null) : Promise.resolve<readonly string[]>([]),
    needsCliDetect ? deps.readRateLimitState().catch(() => null) : Promise.resolve<RateLimitState | null>(null)
  ])
  const installedSet = installedRaw ? new Set(installedRaw) : null
  const providersById = fabricSnap ? new Map(fabricSnap.providers.map((p) => [p.id, p])) : null
  const routeGroups = fabricSnap?.routeGroups ?? []
  const globalDefault = (deps.readGlobalDefaultModelFabric ?? readHostGlobalDefaultModelFabric)()
  const checkSignIn = deps.checkAgentSignIn ?? defaultCheckAgentSignIn
  const signInCache = new Map<BotAgent, EmployeeSignInVerdict>()
  const usableKeyCache = new Map<string, number | null>()

  const uncheckedParts: PelagoRestartCheckUncheckedPart[] = []
  let sawReadinessUnchecked = false
  let sawUnlistedModel = false

  const missingPrograms = new Map<string, MergedBucket>()
  const signedOutPrograms = new Map<string, MergedBucket>()
  const missingModels = new Map<string, MergedBucket>()
  const missingKeys = new Map<string, MergedBucket>()

  for (const bot of localActive) {
    if (signal.aborted) {
      sawReadinessUnchecked = true
      break
    }
    const selection = effectiveFabricSelectionForBot(bot, globalDefault)

    if (bot.agent !== 'pelago-direct') {
      const programLabel = tuiAgentDisplayName(bot.agent) ?? bot.agent
      if (installedSet === null) {
        sawReadinessUnchecked = true
      } else if (!installedSet.has(bot.agent)) {
        pushBucket(missingPrograms, bot.agent, programLabel, bot)
      } else if (!selection) {
        let signIn = signInCache.get(bot.agent)
        if (!signIn) {
          signIn = await checkSignIn(bot.agent, rateState, signal).catch(
            (): EmployeeSignInVerdict => 'unchecked'
          )
          signInCache.set(bot.agent, signIn)
        }
        if (signIn === 'signed_out') {
          pushBucket(signedOutPrograms, bot.agent, programLabel, bot)
        } else if (signIn === 'unchecked') {
          sawReadinessUnchecked = true
        }
      }
    }

    if (selection) {
      if (!fabricSnap || !providersById) {
        sawReadinessUnchecked = true
        continue
      }
      const verdict = evaluateModelRoutingSelection(selection, providersById, routeGroups)
      if (verdict.status === 'broken') {
        const key = `${selection.providerId}/${selection.modelId}`.toLowerCase()
        pushBucket(missingModels, key, verdict.label, bot)
        continue
      }
      if (verdict.status === 'unchecked_unlisted') {
        sawUnlistedModel = true
      }
      if (selection.providerId === PELAGO_ROUTE_GROUP_PROVIDER_ID) {
        const group = routeGroups.find((g) => g.id === selection.modelId)
        if (!group || !isModelFabricRouteGroupRunnable(group, providersById)) {
          pushBucket(missingKeys, `group:${selection.modelId}`, group?.label || selection.modelId, bot)
        } else {
          let anyOk = false
          let anyUnchecked = false
          for (const target of group.targets) {
            if (target.enabled === false) {
              continue
            }
            const provider = providersById.get(target.providerId)
            if (!provider || !provider.enabled || isModelExplicitlyDisabledOnProvider(provider, target.modelId)) {
              continue
            }
            const keyState = await checkProviderHasUsableKey(provider, deps, usableKeyCache)
            if (keyState === 'ok') {
              anyOk = true
              break
            }
            if (keyState === 'unchecked') {
              anyUnchecked = true
            }
          }
          if (!anyOk) {
            if (anyUnchecked) {
              sawReadinessUnchecked = true
            } else {
              pushBucket(missingKeys, `group:${group.id}`, group.label || group.id, bot)
            }
          }
        }
      } else {
        const provider = providersById.get(selection.providerId)
        if (provider) {
          const keyState = await checkProviderHasUsableKey(provider, deps, usableKeyCache)
          if (keyState === 'broken') {
            pushBucket(missingKeys, provider.id, provider.label || provider.id, bot)
          } else if (keyState === 'unchecked') {
            sawReadinessUnchecked = true
          }
        }
      }
    } else if (bot.agent === 'pelago-direct') {
      if (!fabricSnap || !providersById) {
        sawReadinessUnchecked = true
        continue
      }
      const candidates = fabricSnap.providers.filter(isModelFabricProviderAuthReady)
      let anyReady = false
      let anyUnchecked = false
      for (const p of candidates) {
        const state = await checkProviderHasUsableKey(p, deps, usableKeyCache)
        if (state === 'ok') {
          anyReady = true
          break
        }
        if (state === 'unchecked') {
          anyUnchecked = true
        }
      }
      if (!anyReady) {
        if (anyUnchecked) {
          sawReadinessUnchecked = true
        } else {
          pushBucket(missingKeys, '__none__', 'Model Routing Center', bot)
        }
      }
    }
  }

  const findings: PelagoRestartCheckFinding[] = []

  const emitMerged = (
    map: Map<string, MergedBucket>,
    prefix: string,
    kind: PelagoRestartCheckFinding['kind'],
    targetFor: (bucket: MergedBucket) => PelagoRestartCheckFinding['actionTarget']
  ) => {
    for (const [key, bucket] of map.entries()) {
      const sortedIds = bucket.bots.map((b) => b.id).sort()
      findings.push({
        id: `emp:${prefix}:${key}`,
        fingerprint: restartCheckFingerprint([kind, key, ...sortedIds]),
        category: 'employee_readiness',
        kind,
        subjectName: bucket.label,
        relatedName: bucket.bots[0]?.name ?? null,
        affectedCount: bucket.bots.length,
        actionTarget: targetFor(bucket),
        detectedAt: now
      })
    }
  }

  emitMerged(missingPrograms, 'program_missing', 'employee_program_missing', () => ({
    kind: 'agents_settings'
  }))
  emitMerged(signedOutPrograms, 'not_signed_in', 'employee_not_signed_in', () => ({
    kind: 'accounts_settings'
  }))
  emitMerged(missingModels, 'model_missing', 'employee_model_missing', (bucket) =>
    bucket.bots.length === 1
      ? { kind: 'employee_settings', botId: bucket.bots[0]!.id }
      : { kind: 'model_routing' }
  )
  emitMerged(missingKeys, 'provider_no_key', 'employee_provider_no_key', () => ({
    kind: 'model_routing'
  }))

  if (sawReadinessUnchecked) {
    uncheckedParts.push({
      source: 'employee_readiness',
      reason: signal.aborted ? 'timeout' : 'read_failed'
    })
  }
  if (sawUnlistedModel) {
    uncheckedParts.push({ source: 'model_routing', reason: 'unverified' })
  }

  return { findings, uncheckedParts }
}
