// Runtime wrappers for Pelago model routing (3-layer policy load, live catalog routing, background task routing).
import type { Bot, BotAgent } from '../../../shared/bot-types'
import { modelFabricSelectionsEqual } from '../../../shared/model-fabric/model-fabric-identifiers'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { ancestorDepartmentsOf } from '../../../shared/ztc-bots/pelago-department-tree'
import {
  CORRUPT_MODEL_POLICY_FAIL_CLOSED,
  lockModelPolicyFailClosed,
  resolveEffectiveModelPolicy,
  type EffectivePelagoModelPolicy
} from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import { resolveModelClassification } from '../../../shared/ztc-bots/pelago-model-registry-defaults'
import type {
  PelagoModelCatalogEntry,
  PelagoModelPolicy,
  PelagoTaskKind
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { evaluateLayeredBotBudgetStatus } from './pelago-layered-budget'
import { buildPelagoModelCatalog } from './pelago-model-catalog-aggregator'
import { readCompanyModelPolicy, readModelCatalogOverrides } from './pelago-model-registry-store'
import { resolveModelRoute, type ModelRouteRequest } from './pelago-model-router'

/** Computes effective 3-layer policy synchronously from pre-loaded company policy & departments. */
export function resolveEffectiveModelPolicyFromLoaded(
  company: PelagoModelPolicy | null,
  departments: readonly PelagoDepartmentRecord[],
  bot: Bot,
  departmentsUnavailable = false
): EffectivePelagoModelPolicy {
  if (departmentsUnavailable) {
    const guardedCompany = company?.budget
      ? lockModelPolicyFailClosed({ ...CORRUPT_MODEL_POLICY_FAIL_CLOSED, budget: company.budget })
      : CORRUPT_MODEL_POLICY_FAIL_CLOSED
    return resolveEffectiveModelPolicy({
      company: guardedCompany,
      departmentChain: [],
      bot: bot.modelPolicy
    })
  }
  const org = normalizeBotOrg(bot)
  const deptId = org.departmentId ?? departments.find((d) => d.headBotId === bot.id)?.deptId ?? null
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
  return resolveEffectiveModelPolicy({
    company,
    departmentChain: chain,
    bot: bot.modelPolicy
  })
}

/** Loads Company -> Ancestor Departments -> Bot policy hierarchy for `bot` (fails closed on DB failure). */
export async function loadEffectiveModelPolicyForBot(
  runtime: Pick<OrcaRuntimeService, 'pelagoOrg'>,
  bot: Bot
): Promise<{
  effective: EffectivePelagoModelPolicy
  company: PelagoModelPolicy | null
  departments: PelagoDepartmentRecord[]
  departmentsUnavailable: boolean
}> {
  let departmentsUnavailable = false
  const [company, departments] = await Promise.all([
    readCompanyModelPolicy(),
    runtime.pelagoOrg.listDepartments().catch(() => {
      departmentsUnavailable = true
      return [] as PelagoDepartmentRecord[]
    })
  ])
  return {
    effective: resolveEffectiveModelPolicyFromLoaded(
      company,
      departments,
      bot,
      departmentsUnavailable
    ),
    company,
    departments,
    departmentsUnavailable
  }
}

function resolveFallbackTier(
  bot: Bot,
  allEntries: readonly PelagoModelCatalogEntry[],
  overrides: Awaited<ReturnType<typeof readModelCatalogOverrides>>
) {
  const fallbackModel = bot.modelFabric?.modelId ?? bot.launch?.model
  const fallbackProviderId = bot.modelFabric?.providerId
  if (!fallbackModel) {
    return { fallbackModel, fallbackProviderId, fallbackModelTier: undefined }
  }
  const needle = fallbackModel.toLowerCase()
  const hit = allEntries.find(
    (e) =>
      (e.providerId ?? undefined) === (fallbackProviderId ?? undefined) &&
      (e.agent === bot.agent || Boolean(e.compatibleAgents?.includes(bot.agent))) &&
      e.modelId.toLowerCase() === needle
  )
  const fallbackModelTier =
    hit?.tier ??
    resolveModelClassification(bot.agent, fallbackModel, overrides, fallbackProviderId).tier
  return { fallbackModel, fallbackProviderId, fallbackModelTier }
}

/** Convenience runtime resolver aggregating catalog + effective policy for a bot. */
export async function resolveBotModelRouteRuntime(
  runtime: OrcaRuntimeService,
  bot: Bot,
  request: Omit<
    ModelRouteRequest,
    'fallbackAgent' | 'fallbackProviderId' | 'fallbackModel' | 'fallbackModelTier'
  >
) {
  const [{ effective, company, departments, departmentsUnavailable }, fullCatalog, overrides] =
    await Promise.all([
      loadEffectiveModelPolicyForBot(runtime, bot),
      buildPelagoModelCatalog(runtime, { includeExcluded: true }),
      readModelCatalogOverrides().catch(() => [])
    ])
  const entries = fullCatalog.entries.filter((e) => e.tier !== 'excluded')
  const catalog = { ...fullCatalog, entries }
  const budgetHardLocked =
    request.budgetHardLocked ??
    evaluateLayeredBotBudgetStatus({
      bot,
      companyPolicy: company,
      departments,
      departmentsUnavailable,
      allBots: runtime.bots.list(),
      effectiveBudget: effective.budget
    }).hardLocked
  const { fallbackModel, fallbackProviderId, fallbackModelTier } = resolveFallbackTier(
    bot,
    fullCatalog.entries,
    overrides
  )
  const decision = resolveModelRoute(
    {
      ...request,
      budgetHardLocked,
      fallbackAgent: bot.agent,
      ...(fallbackProviderId ? { fallbackProviderId } : {}),
      fallbackModel,
      fallbackModelTier
    },
    effective,
    entries
  )
  return { decision, effective, catalog }
}

/**
 * Binds a background run (`tidy_up` / `look_around`) to a cheaper configured tier/specialty chain,
 * and clamps to `economy` whenever the bot's hard budget cap is active.
 */
export async function resolveBackgroundTaskBot(
  runtime: OrcaRuntimeService,
  bot: Bot,
  taskKind: Extract<PelagoTaskKind, 'tidy_up' | 'look_around'>,
  supportsAgent: (agent: BotAgent) => boolean
): Promise<Bot> {
  let budgetHardLocked = false
  let policyChecked = false
  try {
    const { effective, company, departments, departmentsUnavailable } =
      await loadEffectiveModelPolicyForBot(runtime, bot)
    budgetHardLocked = evaluateLayeredBotBudgetStatus({
      bot,
      companyPolicy: company,
      departments,
      departmentsUnavailable,
      allBots: runtime.bots.list(),
      effectiveBudget: effective.budget
    }).hardLocked
    policyChecked = true
    if (effective.routingMode === 'fixed' && !budgetHardLocked) {
      return bot
    }
    const rule = effective.taskRules[taskKind]
    const targetTier = budgetHardLocked ? 'economy' : (rule?.tier ?? 'economy')
    const hasTierChain = (effective.tierChains[targetTier]?.length ?? 0) > 0
    const hasSpecialtyChain = Boolean(
      rule?.specialty && (effective.specialtyChains[rule.specialty]?.length ?? 0) > 0
    )
    if (!budgetHardLocked && !hasTierChain && !hasSpecialtyChain) {
      return bot
    }
    const [fullCatalog, overrides] = await Promise.all([
      buildPelagoModelCatalog(runtime, { includeExcluded: true }),
      readModelCatalogOverrides().catch(() => [])
    ])
    const supportedEntries = fullCatalog.entries.flatMap((entry) => {
      if (entry.tier === 'excluded') {
        return []
      }
      const isDirectFabric = entry.agent === 'pelago-direct' && Boolean(entry.providerId)
      if (!entry.installed && !isDirectFabric) {
        return []
      }
      const candidates =
        entry.providerId && entry.compatibleAgents?.length ? entry.compatibleAgents : [entry.agent]
      const supported = candidates.filter(supportsAgent)
      if (supported.length === 0) {
        return []
      }
      const nextAgent =
        bot.agent === 'pelago-direct' && supported.includes('pelago-direct')
          ? 'pelago-direct'
          : supported.includes(entry.agent)
            ? entry.agent
            : supported[0]!
      return [
        nextAgent === entry.agent &&
        (!entry.compatibleAgents || supported.length === entry.compatibleAgents.length)
          ? entry
          : { ...entry, agent: nextAgent, compatibleAgents: supported }
      ]
    })
    if (supportedEntries.length === 0) {
      if (budgetHardLocked) {
        throw new Error(`Bot ${bot.name} is budget hard-locked and has no supported economy model.`)
      }
      return bot
    }
    const { fallbackModel, fallbackProviderId, fallbackModelTier } = resolveFallbackTier(
      bot,
      fullCatalog.entries,
      overrides
    )
    const allowHttpDirect =
      bot.agent === 'pelago-direct' ||
      supportsAgent('pelago-direct') ||
      Boolean(bot.modelFabric)
    const decision = resolveModelRoute(
      {
        taskKind,
        tier: targetTier,
        ...(rule?.specialty ? { specialty: rule.specialty } : {}),
        requiresTools: taskKind === 'look_around',
        allowHttpDirect,
        actsForOwner: true,
        budgetHardLocked,
        fallbackAgent: bot.agent,
        ...(fallbackProviderId ? { fallbackProviderId } : {}),
        fallbackModel,
        fallbackModelTier
      },
      effective,
      supportedEntries
    )
    if (!supportsAgent(decision.agent)) {
      if (budgetHardLocked) {
        throw new Error(`Bot ${bot.name} is budget hard-locked; routed agent is unsupported.`)
      }
      return bot
    }
    const baseLaunch =
      decision.agent === bot.agent ? bot.launch : bot.launchByAgent?.[decision.agent]
    const mergedOptions =
      decision.effort || baseLaunch?.options
        ? { ...baseLaunch?.options, ...(decision.effort ? { effort: decision.effort } : {}) }
        : undefined
    // Never fall back to a potentially Frontier `baseLaunch.model` when budget hard-lock omitted `decision.model`.
    const nextModel = budgetHardLocked ? decision.model : (decision.model ?? baseLaunch?.model)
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
    const nextFabric =
      decision.providerId && nextModel
        ? { providerId: decision.providerId, modelId: nextModel }
        : undefined
    if (
      decision.agent === bot.agent &&
      nextPermission === bot.permissionMode &&
      modelFabricSelectionsEqual(nextFabric, bot.modelFabric) &&
      JSON.stringify(nextLaunch ?? null) === JSON.stringify(bot.launch ?? null)
    ) {
      return bot
    }
    const { modelFabric: _clearedFabric, ...botWithoutFabric } = bot
    return {
      ...botWithoutFabric,
      ...(nextFabric ? { modelFabric: nextFabric } : {}),
      agent: decision.agent,
      launch: nextLaunch,
      permissionMode: nextPermission
    }
  } catch (err) {
    if (budgetHardLocked || !policyChecked) {
      throw err
    }
    return bot
  }
}
