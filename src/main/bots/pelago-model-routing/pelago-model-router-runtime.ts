// Runtime wrappers for Pelago model routing (3-layer policy load, live catalog routing, background task routing).
import type { Bot, BotAgent } from '../../../shared/bot-types'
import { ancestorDepartmentsOf } from '../../../shared/ztc-bots/pelago-department-tree'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import {
  resolveEffectiveModelPolicy,
  type EffectivePelagoModelPolicy
} from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import type { PelagoTaskKind } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { buildPelagoModelCatalog } from './pelago-model-catalog-aggregator'
import { readCompanyModelPolicy } from './pelago-model-registry-store'
import { resolveModelRoute, type ModelRouteRequest } from './pelago-model-router'

/** Loads Company -> Ancestor Departments -> Bot policy hierarchy for `bot`. */
export async function loadEffectiveModelPolicyForBot(
  runtime: Pick<OrcaRuntimeService, 'pelagoOrg'>,
  bot: Bot
): Promise<{
  effective: EffectivePelagoModelPolicy
  departments: PelagoDepartmentRecord[]
}> {
  const [company, departments] = await Promise.all([
    readCompanyModelPolicy(),
    runtime.pelagoOrg.listDepartments().catch(() => [] as PelagoDepartmentRecord[])
  ])
  const org = normalizeBotOrg(bot)
  const deptId =
    org.departmentId ?? departments.find((d) => d.headBotId === bot.id)?.deptId ?? null
  const chain = deptId
    ? ancestorDepartmentsOf(departments, deptId)
        .toReversed()
        .map((d) => d.modelPolicy)
    : []
  if (deptId) {
    const selfDept = departments.find((d) => d.deptId === deptId)
    if (selfDept) {
      chain.push(selfDept.modelPolicy)
    }
  }
  return {
    effective: resolveEffectiveModelPolicy({ company, departmentChain: chain, bot: bot.modelPolicy }),
    departments
  }
}

/** Convenience runtime resolver aggregating catalog + effective policy for a bot. */
export async function resolveBotModelRouteRuntime(
  runtime: OrcaRuntimeService,
  bot: Bot,
  request: Omit<ModelRouteRequest, 'fallbackAgent' | 'fallbackModel'>
) {
  const [{ effective }, catalog] = await Promise.all([
    loadEffectiveModelPolicyForBot(runtime, bot),
    buildPelagoModelCatalog(runtime, { includeExcluded: false })
  ])
  const decision = resolveModelRoute(
    { ...request, fallbackAgent: bot.agent, fallbackModel: bot.launch?.model },
    effective,
    catalog.entries
  )
  return { decision, effective, catalog }
}

/**
 * Optionally binds a background run (`tidy_up` / `look_around`) to a cheaper configured tier/specialty chain.
 * Pre-filters catalog by `supportsAgent`, preserves saved per-agent launch options, and steps down
 * `full-access` -> `ask` on unauthorized cross-provider routes.
 */
export async function resolveBackgroundTaskBot(
  runtime: OrcaRuntimeService,
  bot: Bot,
  taskKind: Extract<PelagoTaskKind, 'tidy_up' | 'look_around'>,
  supportsAgent: (agent: BotAgent) => boolean
): Promise<Bot> {
  try {
    const { effective } = await loadEffectiveModelPolicyForBot(runtime, bot)
    if (effective.routingMode === 'fixed') {
      return bot
    }
    const rule = effective.taskRules[taskKind]
    const targetTier = rule?.tier ?? 'economy'
    const hasTierChain = (effective.tierChains[targetTier]?.length ?? 0) > 0
    const hasSpecialtyChain = Boolean(
      rule?.specialty && (effective.specialtyChains[rule.specialty]?.length ?? 0) > 0
    )
    if (!hasTierChain && !hasSpecialtyChain) {
      return bot
    }
    const catalog = await buildPelagoModelCatalog(runtime, { includeExcluded: false })
    const supportedEntries = catalog.entries.filter((entry) => supportsAgent(entry.agent))
    if (supportedEntries.length === 0) {
      return bot
    }
    const decision = resolveModelRoute(
      {
        taskKind,
        tier: targetTier,
        ...(rule?.specialty ? { specialty: rule.specialty } : {}),
        requiresTools: taskKind === 'look_around',
        actsForOwner: true,
        fallbackAgent: bot.agent,
        fallbackModel: bot.launch?.model
      },
      effective,
      supportedEntries
    )
    if (!supportsAgent(decision.agent)) {
      return bot
    }
    const baseLaunch =
      decision.agent === bot.agent ? bot.launch : bot.launchByAgent?.[decision.agent]
    const mergedOptions =
      decision.effort || baseLaunch?.options
        ? {
            ...baseLaunch?.options,
            ...(decision.effort ? { effort: decision.effort } : {})
          }
        : undefined
    const nextModel = decision.model ?? baseLaunch?.model
    const nextLaunch =
      nextModel || mergedOptions
        ? {
            ...(nextModel ? { model: nextModel } : {}),
            ...(mergedOptions ? { options: mergedOptions } : {})
          }
        : undefined
    const nextPermission =
      decision.permissionStepDownRequired && bot.permissionMode === 'full-access'
        ? 'ask'
        : bot.permissionMode
    if (
      decision.agent === bot.agent &&
      nextPermission === bot.permissionMode &&
      JSON.stringify(nextLaunch ?? null) === JSON.stringify(bot.launch ?? null)
    ) {
      return bot
    }
    return {
      ...bot,
      agent: decision.agent,
      launch: nextLaunch,
      permissionMode: nextPermission
    }
  } catch {
    return bot
  }
}
