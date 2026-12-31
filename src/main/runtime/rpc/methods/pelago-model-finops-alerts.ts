// Shared FinOps budget alert evaluator used by both `pelago.models.finopsSummary` and `pelago.models.finopsDaily`.
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import { ancestorDepartmentsOf } from '../../../../shared/ztc-bots/pelago-department-tree'
import type { PelagoBotBudgetStatus } from '../../../../shared/ztc-bots/pelago-model-finops-types'
import type {
  PelagoModelBudget,
  PelagoModelPolicy
} from '../../../../shared/ztc-bots/pelago-model-registry-schema'
import { normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'
import type { PelagoModelLedgerRemote } from '../../../bots/db-worker/pelago-model-ledger-ops'
import { collectDepartmentSubtreeIds } from '../../../bots/pelago-model-routing/pelago-layered-budget'
import { evaluateBotBudgetStatus } from '../../../bots/pelago-model-routing/pelago-model-budget'
import { computeDepartmentTotalsFromSnapshot } from '../../../bots/pelago-model-routing/pelago-model-ledger-schema'
import { resolveEffectiveModelPolicyFromLoaded } from '../../../bots/pelago-model-routing/pelago-model-router-runtime'

const APPROACHING_HARD_CAP_RATIO = 0.8

function evaluateScopeBudgetAlert(
  scopeId: string,
  budget: PelagoModelBudget,
  totals: { dailyUsd: number; weeklyUsd: number; dailyQuotaUnits: number },
  scopeName: string
): PelagoBotBudgetStatus | null {
  const effectiveBudget: PelagoModelBudget = {
    ...budget,
    ...(budget.dailySoftUsd === undefined &&
    budget.dailyHardUsd !== undefined &&
    budget.dailyHardUsd > 0
      ? { dailySoftUsd: budget.dailyHardUsd * APPROACHING_HARD_CAP_RATIO }
      : {}),
    ...(budget.weeklySoftUsd === undefined &&
    budget.weeklyHardUsd !== undefined &&
    budget.weeklyHardUsd > 0
      ? { weeklySoftUsd: budget.weeklyHardUsd * APPROACHING_HARD_CAP_RATIO }
      : {}),
    ...(budget.dailySoftQuotaUnits === undefined &&
    budget.dailyHardQuotaUnits !== undefined &&
    budget.dailyHardQuotaUnits > 0
      ? { dailySoftQuotaUnits: budget.dailyHardQuotaUnits * APPROACHING_HARD_CAP_RATIO }
      : {})
  }
  const status = evaluateBotBudgetStatus(scopeId, effectiveBudget, totals, scopeName)
  return status.level !== 'ok' ? status : null
}

export function collectSubtreeMemberIds(
  departments: readonly PelagoDepartmentRecord[],
  subtreeIds: readonly string[],
  allBots: readonly Bot[]
): string[] {
  const subtreeSet = new Set(subtreeIds)
  const botIds = new Set<string>()
  for (const dept of departments) {
    if (subtreeSet.has(dept.deptId) && dept.headBotId) {
      botIds.add(dept.headBotId)
    }
  }
  for (const bot of allBots) {
    const dep = normalizeBotOrg(bot).departmentId
    if (dep && subtreeSet.has(dep)) {
      botIds.add(bot.id)
    }
  }
  return [...botIds]
}

export async function collectFinopsBudgetAlerts(input: {
  ledger: Pick<PelagoModelLedgerRemote, 'readAllSpendTotalsSnapshot'>
  isOwner: boolean
  usageScope?: 'all' | 'company' | 'engineering'
  scopedBot: Bot | null
  deptId?: string
  company: PelagoModelPolicy | null
  departments: readonly PelagoDepartmentRecord[]
  departmentsUnavailable: boolean
  allBots: readonly Bot[]
}): Promise<PelagoBotBudgetStatus[]> {
  const {
    ledger,
    isOwner,
    usageScope,
    scopedBot,
    deptId,
    company,
    departments,
    departmentsUnavailable,
    allBots
  } = input
  if (usageScope === 'engineering') {
    return []
  }
  const alertCandidates = scopedBot
    ? [scopedBot]
    : deptId
      ? allBots.filter((b) => normalizeBotOrg(b).departmentId === deptId)
      : allBots
  const needsSpendSnapshot =
    (isOwner &&
      (Boolean(company?.budget) ||
        (!departmentsUnavailable && departments.some((d) => Boolean(d.modelPolicy?.budget))))) ||
    alertCandidates.some((bot) =>
      Boolean(
        resolveEffectiveModelPolicyFromLoaded(company, departments, bot, departmentsUnavailable)
          .budget
      )
    )
  const spendSnapshot = needsSpendSnapshot ? await ledger.readAllSpendTotalsSnapshot() : null
  if (!spendSnapshot) {
    return []
  }
  const zeroTotals = { dailyUsd: 0, weeklyUsd: 0, dailyQuotaUnits: 0 }
  const budgetAlerts: PelagoBotBudgetStatus[] = []
  if (isOwner) {
    if (company?.budget) {
      const companyAlert = evaluateScopeBudgetAlert(
        'company',
        company.budget,
        spendSnapshot.company,
        'Company'
      )
      if (companyAlert) {
        budgetAlerts.push(companyAlert)
      }
    }
    if (!departmentsUnavailable) {
      const scopedDeptIds = deptId
        ? new Set([
            ...collectDepartmentSubtreeIds(departments, deptId),
            ...ancestorDepartmentsOf(departments, deptId).map((d) => d.deptId)
          ])
        : scopedBot
          ? (() => {
              const botDeptId =
                normalizeBotOrg(scopedBot).departmentId ??
                departments.find((d) => d.headBotId === scopedBot.id)?.deptId ??
                null
              return botDeptId
                ? new Set([
                    botDeptId,
                    ...ancestorDepartmentsOf(departments, botDeptId).map((d) => d.deptId)
                  ])
                : new Set<string>()
            })()
          : null
      for (const dept of departments) {
        if (!dept.modelPolicy?.budget) {
          continue
        }
        if (scopedDeptIds && !scopedDeptIds.has(dept.deptId)) {
          continue
        }
        const subtreeIds = collectDepartmentSubtreeIds(departments, dept.deptId)
        const memberBotIds = collectSubtreeMemberIds(departments, subtreeIds, allBots)
        const totals = computeDepartmentTotalsFromSnapshot(
          spendSnapshot,
          subtreeIds,
          memberBotIds
        )
        const deptAlert = evaluateScopeBudgetAlert(
          `dept:${dept.deptId}`,
          dept.modelPolicy.budget,
          totals,
          `Dept: ${dept.name}`
        )
        if (deptAlert) {
          budgetAlerts.push(deptAlert)
        }
      }
    }
  }
  for (const bot of alertCandidates) {
    const effective = resolveEffectiveModelPolicyFromLoaded(
      company,
      departments,
      bot,
      departmentsUnavailable
    )
    if (!effective.budget) {
      continue
    }
    const totals = spendSnapshot.byBot[bot.id] ?? zeroTotals
    const status = evaluateBotBudgetStatus(bot.id, effective.budget, totals, bot.name)
    if (status.level !== 'ok') {
      budgetAlerts.push(status)
    }
  }
  return budgetAlerts
}
