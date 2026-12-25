// FinOps summary RPC method (`pelago.models.finopsSummary`) with caller scoping and single-pass policy loading.
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import { ancestorDepartmentsOf } from '../../../../shared/ztc-bots/pelago-department-tree'
import type { PelagoBotBudgetStatus } from '../../../../shared/ztc-bots/pelago-model-finops-types'
import type { PelagoModelBudget } from '../../../../shared/ztc-bots/pelago-model-registry-schema'
import {
  PelagoModelClearLedgerParams,
  PelagoModelFinopsSummaryParams
} from '../../../../shared/ztc-bots/pelago-model-routing-rpc-params'
import { normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'
import { collectDepartmentSubtreeIds } from '../../../bots/pelago-model-routing/pelago-layered-budget'
import { evaluateBotBudgetStatus } from '../../../bots/pelago-model-routing/pelago-model-budget'
import { buildPelagoModelCatalog } from '../../../bots/pelago-model-routing/pelago-model-catalog-aggregator'
import {
  failClosedFinopsSavings,
  reconcileHonestFinopsSavings,
  type HonestSavingsPolicyContext
} from '../../../bots/pelago-model-routing/pelago-model-finops-honest-savings'
import { resolveEffectiveModelPolicy } from '../../../../shared/ztc-bots/pelago-model-policy-resolution'
import { computeDepartmentTotalsFromSnapshot } from '../../../bots/pelago-model-routing/pelago-model-ledger-schema'
import {
  getHostModelLedgerStore,
  resolveModelLedgerRemote
} from '../../../bots/pelago-model-routing/pelago-model-ledger-store'
import { readCompanyModelPolicy } from '../../../bots/pelago-model-routing/pelago-model-registry-store'
import { resolveEffectiveModelPolicyFromLoaded } from '../../../bots/pelago-model-routing/pelago-model-router-runtime'
import { botTurnFor } from '../../../bots/bot-turn-for'
import { resolveCallerBotFromRpc } from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { getContextBotCliAuth } from '../server/bot-cli-auth-tokens'
import { defineMethod, InvalidArgumentError } from '../core'
import { assertHostDesktopOwner } from './bots-caller-gates'
import { findPelagoBotBySelector } from './pelago-model-bot-actions-methods'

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

function collectSubtreeMemberIds(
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

export const PELAGO_MODEL_CLEAR_LEDGER_METHOD = defineMethod({
  name: 'pelago.models.clearLedger',
  permission: 'host-admin',
  params: PelagoModelClearLedgerParams,
  handler: async (_params, context) => {
    assertHostDesktopOwner(context, 'Only the desktop owner can clear the model FinOps ledger.')
    try {
      const ledger =
        context.runtime.pelagoModelLedger ??
        resolveModelLedgerRemote(() => getHostModelLedgerStore())
      const deleted = await ledger.clearUsageEvents()
      context.runtime.notifyBotsChanged?.({ kinds: ['finops'] })
      return { ok: true as const, deleted }
    } catch {
      throw new InvalidArgumentError('Model FinOps ledger is temporarily unavailable.')
    }
  }
})

export const PELAGO_MODEL_FINOPS_METHOD = defineMethod({
  name: 'pelago.models.finopsSummary',
  permission: 'workspace',
  params: PelagoModelFinopsSummaryParams,
  handler: async (params, context) => {
    if (!context.caller || context.plugin) {
      throw new InvalidArgumentError(
        'FinOps queries require an identified Pelago UI or verified bot caller.'
      )
    }
    const resolved = resolveCallerBotFromRpc(context, params)
    // Explicit owner allowlist rather than denylist.
    const isOwner =
      !resolved.isAgent &&
      getContextBotCliAuth(context) === null &&
      (context.caller.kind === 'desktop' ||
        (context.caller.kind === 'paired-device' && !context.caller.agent))
    if (!isOwner && !resolved.callerBot) {
      throw new InvalidArgumentError(
        'Run finops queries from Pelago UI or inside a verified bot session.'
      )
    }
    let allowRecentRoutes = params.includeRecentRoutes === true
    if (!isOwner && resolved.callerBot) {
      if (resolved.callerBot.paused) {
        throw new InvalidArgumentError('Paused bots cannot query FinOps summaries.')
      }
      if (params.deptId) {
        throw new InvalidArgumentError('Bot callers may only query their own FinOps usage.')
      }
      if (params.scope && params.scope !== 'company') {
        throw new InvalidArgumentError('Bot callers may only query their own company FinOps usage.')
      }
      if (params.botId) {
        const requested = findPelagoBotBySelector(context, params.botId)
        if (requested.id !== resolved.callerBot.id) {
          throw new InvalidArgumentError('Bot callers may only query their own FinOps usage.')
        }
      }
      if (allowRecentRoutes && resolved.verifiedSessionId) {
        const turnOrigin = await botTurnFor(context.runtime, resolved.verifiedSessionId, {
          verifiedSessionId: resolved.verifiedSessionId
        }).catch(() => 'unknown')
        if (turnOrigin !== 'owner') {
          allowRecentRoutes = false
        }
      } else if (allowRecentRoutes) {
        allowRecentRoutes = false
      }
    }
    const scopedBot = isOwner
      ? params.botId
        ? findPelagoBotBySelector(context, params.botId)
        : null
      : resolved.callerBot
    const deptId = isOwner ? params.deptId : undefined
    const usageScope = isOwner ? params.scope : 'company'

    let departmentsUnavailable = false
    const [company, departments, catalog] = await Promise.all([
      readCompanyModelPolicy(),
      context.runtime.pelagoOrg.listDepartments().catch(() => {
        departmentsUnavailable = true
        return [] as PelagoDepartmentRecord[]
      }),
      buildPelagoModelCatalog(context.runtime, { includeExcluded: false }).catch(() => null)
    ])
    const allBots = context.runtime.bots.enabled() ? context.runtime.bots.list() : []

    try {
      const ledger =
        context.runtime.pelagoModelLedger ??
        resolveModelLedgerRemote(() => getHostModelLedgerStore())
      const deptSubtreeIds = deptId ? collectDepartmentSubtreeIds(departments, deptId) : undefined
      const deptMemberBotIds = deptSubtreeIds
        ? collectSubtreeMemberIds(departments, deptSubtreeIds, allBots)
        : undefined
      const rawSummary = await ledger.summarizeUsage({
        windowDays: params.windowDays ?? 7,
        ...(scopedBot ? { botId: scopedBot.id } : {}),
        ...(deptId ? { deptId, departments, memberBotIds: deptMemberBotIds } : {}),
        ...(usageScope && usageScope !== 'all' ? { scope: usageScope } : {}),
        ...(allowRecentRoutes ? { includeRecentRoutes: true } : {})
      })
      const scopedPolicy: HonestSavingsPolicyContext | null = scopedBot
        ? resolveEffectiveModelPolicyFromLoaded(company, departments, scopedBot, departmentsUnavailable)
        : deptId
          ? resolveEffectiveModelPolicy({
              company,
              departmentChain: [
                ...ancestorDepartmentsOf(departments, deptId).map((d) => d.modelPolicy),
                departments.find((d) => d.deptId === deptId)?.modelPolicy
              ]
            })
          : company
      const summary = catalog
        ? reconcileHonestFinopsSavings(rawSummary, catalog.entries, scopedPolicy)
        : failClosedFinopsSavings(rawSummary)

      if (usageScope === 'engineering') {
        return { ...summary, budgetAlerts: [] }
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
      const zeroTotals = { dailyUsd: 0, weeklyUsd: 0, dailyQuotaUnits: 0 }

      const budgetAlerts: PelagoBotBudgetStatus[] = []
      if (isOwner && spendSnapshot) {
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

      if (spendSnapshot) {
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
      }
      return { ...summary, budgetAlerts }
    } catch {
      throw new InvalidArgumentError('Model FinOps ledger is temporarily unavailable.')
    }
  }
})
