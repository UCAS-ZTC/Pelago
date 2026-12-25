// Owner-only isolation guards for department/bot `modelPolicy` boundaries under autonomous governance modes.
import type { Bot, BotAgent } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { ancestorDepartmentsOf } from '../../../shared/ztc-bots/pelago-department-tree'
import { compareRoutableTiers } from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import { resolveModelClassification } from '../../../shared/ztc-bots/pelago-model-registry-defaults'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError, type RpcContext } from '../../runtime/rpc/core'
import { ownerOnly } from '../../runtime/rpc/methods/bots-caller-gates'
import { isBotBudgetHardLocked } from '../pelago-model-routing/pelago-model-budget'
import { readModelCatalogOverrides } from '../pelago-model-routing/pelago-model-registry-store'
import { loadEffectiveModelPolicyForBot } from '../pelago-model-routing/pelago-model-router-runtime'

/** Resolves the department governing `bot`'s model policy (explicit `departmentId` or `headBotId`). */
export function effectiveDepartmentIdForBot(
  allDepts: readonly PelagoDepartmentRecord[],
  bot: Pick<Bot, 'id' | 'org'> | undefined
): string | null {
  if (!bot) {
    return null
  }
  return (
    normalizeBotOrg(bot).departmentId ??
    allDepts.find((entry) => entry.headBotId === bot.id)?.deptId ??
    null
  )
}

/** True when `deptId` or any ancestor department declares a `modelPolicy`. */
export function hasPolicyInDepartmentLineage(
  allDepts: readonly PelagoDepartmentRecord[],
  deptId: string | null | undefined
): boolean {
  if (!deptId) {
    return false
  }
  return Boolean(
    allDepts.find((d) => d.deptId === deptId)?.modelPolicy ||
    ancestorDepartmentsOf(allDepts, deptId).some((a) => Boolean(a.modelPolicy))
  )
}

/** True when `deptId` or any ancestor sets `inheritParent: false` (can relax company ceilings). */
export function hasInheritBreakInDepartmentLineage(
  allDepts: readonly PelagoDepartmentRecord[],
  deptId: string | null | undefined
): boolean {
  if (!deptId) {
    return false
  }
  const self = allDepts.find((d) => d.deptId === deptId)
  return (
    self?.modelPolicy?.inheritParent === false ||
    ancestorDepartmentsOf(allDepts, deptId).some((a) => a.modelPolicy?.inheritParent === false)
  )
}

/** Enforces `ownerOnly` whenever moving `botIds` leaves a policy-governed dept or enters an `inheritParent: false` lineage. */
export function assertBotDepartmentTransferPolicyGuard(
  context: RpcContext,
  allDepts: readonly PelagoDepartmentRecord[],
  bots: readonly Bot[],
  botIds: readonly string[],
  targetDeptId: string | null | undefined
): void {
  const targetBreaksInherit = hasInheritBreakInDepartmentLineage(allDepts, targetDeptId)
  for (const botId of botIds) {
    const currentDept = effectiveDepartmentIdForBot(
      allDepts,
      bots.find((entry) => entry.id === botId)
    )
    if (currentDept === (targetDeptId ?? null)) {
      continue
    }
    if (hasPolicyInDepartmentLineage(allDepts, currentDept) || targetBreaksInherit) {
      ownerOnly(
        context,
        'Only the owner can move a bot across a department governed by a model routing policy.'
      )
    }
  }
}

/** Validates a bot-initiated `bots.org.configureBot` default model change against target's effective `modelPolicy`. */
export async function assertBotConfiguredModelAllowed(
  runtime: OrcaRuntimeService,
  targetBot: Bot,
  nextAgent: BotAgent,
  nextModel: string | undefined
): Promise<void> {
  const [{ effective }, overrides] = await Promise.all([
    loadEffectiveModelPolicyForBot(runtime, targetBot),
    readModelCatalogOverrides().catch(() => [])
  ])
  if (effective.routingMode === 'fixed') {
    throw new InvalidArgumentError(
      'Cannot change subordinate default model while its effective routingMode is "fixed".'
    )
  }
  if (effective.allowedAgents && !effective.allowedAgents.includes(nextAgent)) {
    throw new InvalidArgumentError(
      `Provider "${nextAgent}" is not allowed by ${targetBot.name}'s effective model policy.`
    )
  }
  const hardLocked = await isBotBudgetHardLocked(targetBot.id, effective.budget)
  const ceiling = hardLocked ? 'economy' : effective.maxTier
  if (nextModel) {
    const cls = resolveModelClassification(nextAgent, nextModel, overrides)
    if (cls.tier === 'excluded') {
      throw new InvalidArgumentError(
        `Model "${nextModel}" is excluded by the model classification registry.`
      )
    }
    if (compareRoutableTiers(cls.tier, ceiling) > 0) {
      throw new InvalidArgumentError(
        `Model "${nextModel}" (${cls.tier}) exceeds ${targetBot.name}'s allowed ceiling (${ceiling}).`
      )
    }
  } else if (hardLocked) {
    throw new InvalidArgumentError(
      `${targetBot.name} is budget hard-locked to economy; specify an economy model explicitly.`
    )
  }
}
