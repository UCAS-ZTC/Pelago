// 3-layer (Company aggregate -> Ancestor/Self Department subtree aggregate -> Bot) budget hard-cap evaluator.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { ancestorDepartmentsOf } from '../../../shared/ztc-bots/pelago-department-tree'
import { isFailClosedLocked } from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import type {
  PelagoModelBudget,
  PelagoModelPolicy
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import type { PelagoModelLedgerRemote } from '../db-worker/pelago-model-ledger-ops'
import { evaluateBotBudgetStatus } from './pelago-model-budget'
import {
  computeDepartmentTotalsFromSnapshot,
  type ModelLedgerSpendTotals,
  type ModelLedgerSpendTotalsSnapshot
} from './pelago-model-ledger-schema'
import { getHostModelLedgerRemote, type PelagoModelLedgerStore } from './pelago-model-ledger-store'
import { readCompanyModelPolicy } from './pelago-model-registry-store'
import {
  DEFAULT_INFLIGHT_RESERVE_USD,
  inFlightQuotaFor,
  inFlightUsdFor,
  trackInFlightBudgetRequest,
  withInFlight
} from './pelago-layered-budget-inflight'

export { DEFAULT_INFLIGHT_RESERVE_USD, trackInFlightBudgetRequest }

const ZERO_SPEND_TOTALS: ModelLedgerSpendTotals = {
  dailyUsd: 0,
  weeklyUsd: 0,
  dailyQuotaUnits: 0
}

export type LayeredBudgetCheckResult = {
  hardLocked: boolean
  softWarn: boolean
  reasons: string[]
}

function hasAnyHardCap(budget: PelagoModelBudget | undefined): boolean {
  return Boolean(
    budget &&
    (budget.dailyHardUsd !== undefined ||
      budget.weeklyHardUsd !== undefined ||
      budget.dailyHardQuotaUnits !== undefined)
  )
}

function hasAnyCap(budget: PelagoModelBudget | undefined): boolean {
  return Boolean(
    budget &&
    (hasAnyHardCap(budget) ||
      budget.dailySoftUsd !== undefined ||
      budget.weeklySoftUsd !== undefined ||
      budget.dailySoftQuotaUnits !== undefined)
  )
}

/** Collects `deptId` plus all descendant department IDs (cycle-safe) for subtree aggregate budgeting. */
export function collectDepartmentSubtreeIds(
  departments: readonly PelagoDepartmentRecord[],
  rootDeptId: string
): string[] {
  const result = new Set<string>([rootDeptId])
  let expanded = true
  while (expanded) {
    expanded = false
    for (const dept of departments) {
      if (dept.parentDeptId && result.has(dept.parentDeptId) && !result.has(dept.deptId)) {
        result.add(dept.deptId)
        expanded = true
      }
    }
  }
  return [...result]
}

function departmentChainForBot(
  departments: readonly PelagoDepartmentRecord[],
  bot: Bot
): PelagoDepartmentRecord[] {
  const org = normalizeBotOrg(bot)
  const deptId = org.departmentId ?? departments.find((d) => d.headBotId === bot.id)?.deptId ?? null
  if (!deptId) {
    return []
  }
  const chain = ancestorDepartmentsOf(departments, deptId).toReversed()
  const selfDept = departments.find((d) => d.deptId === deptId)
  if (selfDept) {
    chain.push(selfDept)
  }
  return chain
}

function collectSubtreeMemberBotIds(
  departments: readonly PelagoDepartmentRecord[],
  subtreeIds: readonly string[],
  allBots: readonly Bot[],
  currentBot: Bot | null | undefined
): string[] {
  const subtreeSet = new Set(subtreeIds)
  const botIds = new Set<string>()
  for (const dept of departments) {
    if (subtreeSet.has(dept.deptId) && dept.headBotId) {
      botIds.add(dept.headBotId)
    }
  }
  for (const b of allBots) {
    const dep = normalizeBotOrg(b).departmentId
    if (dep && subtreeSet.has(dep)) {
      botIds.add(b.id)
    }
  }
  if (currentBot) {
    botIds.add(currentBot.id)
  }
  return [...botIds]
}

/** Evaluates Bot individual + Department subtree aggregate + Company aggregate budgets in one pass via DB worker remote. */
export async function evaluateLayeredBotBudgetStatus(input: {
  bot?: Bot | null
  companyPolicy?: PelagoModelPolicy | null
  departments?: readonly PelagoDepartmentRecord[]
  departmentsUnavailable?: boolean
  allBots?: readonly Bot[]
  effectiveBudget?: PelagoModelBudget
  ledger?: PelagoModelLedgerStore | PelagoModelLedgerRemote
  now?: number
}): Promise<LayeredBudgetCheckResult> {
  const {
    bot = null,
    companyPolicy,
    departments = [],
    departmentsUnavailable = false,
    allBots = [],
    effectiveBudget,
    now
  } = input
  if (isFailClosedLocked(companyPolicy)) {
    return {
      hardLocked: true,
      softWarn: false,
      reasons: ['Company model policy is corrupt/unreadable; failing closed.']
    }
  }
  if (departmentsUnavailable && bot !== null) {
    return {
      hardLocked: true,
      softWarn: false,
      reasons: ['Department budget registry unavailable; failing closed.']
    }
  }
  const deptChain = bot ? departmentChainForBot(departments, bot) : []
  const botBudget = bot ? (effectiveBudget ?? bot.modelPolicy?.budget) : undefined
  const companyBudget = companyPolicy?.budget

  const anyCap =
    hasAnyCap(botBudget) ||
    hasAnyCap(companyBudget) ||
    deptChain.some((d) => hasAnyCap(d.modelPolicy?.budget))
  if (!anyCap) {
    return { hardLocked: false, softWarn: false, reasons: [] }
  }

  const anyHard =
    hasAnyHardCap(botBudget) ||
    hasAnyHardCap(companyBudget) ||
    deptChain.some((d) => hasAnyHardCap(d.modelPolicy?.budget))

  let ledgerSource: PelagoModelLedgerStore | PelagoModelLedgerRemote
  try {
    ledgerSource = input.ledger ?? getHostModelLedgerRemote()
  } catch {
    return anyHard
      ? {
          hardLocked: true,
          softWarn: false,
          reasons: ['Budget ledger unavailable; failing closed on configured hard cap.']
        }
      : { hardLocked: false, softWarn: false, reasons: [] }
  }

  const reasons: string[] = []
  let hardLocked = false
  let softWarn = false

  try {
    const snapshot: ModelLedgerSpendTotalsSnapshot | null =
      typeof ledgerSource.readAllSpendTotalsSnapshot === 'function'
        ? await ledgerSource.readAllSpendTotalsSnapshot(now)
        : null

    if (bot && hasAnyCap(botBudget)) {
      const baseTotals = snapshot
        ? (snapshot.byBot[bot.id] ?? ZERO_SPEND_TOTALS)
        : await ledgerSource.readBotSpendTotals(bot.id, now)
      const totals = withInFlight(
        baseTotals,
        inFlightQuotaFor(`bot:${bot.id}`),
        inFlightUsdFor(`bot:${bot.id}`)
      )
      const status = evaluateBotBudgetStatus(bot.id, botBudget, totals, bot.name)
      if (status.hardLocked) {
        hardLocked = true
      } else if (status.level === 'soft_warn') {
        softWarn = true
      }
      reasons.push(...status.reasons)
    }

    for (const dept of deptChain) {
      const deptBudget = dept.modelPolicy?.budget
      if (!hasAnyCap(deptBudget)) {
        continue
      }
      const subtreeIds = collectDepartmentSubtreeIds(departments, dept.deptId)
      const memberBotIds = collectSubtreeMemberBotIds(departments, subtreeIds, allBots, bot)
      const extraQuota = memberBotIds.reduce((sum, id) => sum + inFlightQuotaFor(`bot:${id}`), 0)
      const extraUsd = memberBotIds.reduce((sum, id) => sum + inFlightUsdFor(`bot:${id}`), 0)
      const baseTotals = snapshot
        ? computeDepartmentTotalsFromSnapshot(snapshot, subtreeIds, memberBotIds)
        : await ledgerSource.readDepartmentSpendTotals(subtreeIds, now, memberBotIds)
      const totals = withInFlight(baseTotals, extraQuota, extraUsd)
      const status = evaluateBotBudgetStatus(dept.deptId, deptBudget, totals, dept.name)
      if (status.hardLocked) {
        hardLocked = true
      } else if (status.level === 'soft_warn') {
        softWarn = true
      }
      for (const r of status.reasons) {
        reasons.push(`[Dept: ${dept.name}] ${r}`)
      }
    }

    if (hasAnyCap(companyBudget)) {
      const baseTotals = snapshot
        ? snapshot.company
        : await ledgerSource.readCompanySpendTotals(now)
      const totals = withInFlight(
        baseTotals,
        inFlightQuotaFor('company'),
        inFlightUsdFor('company')
      )
      const status = evaluateBotBudgetStatus('company', companyBudget, totals, 'Company')
      if (status.hardLocked) {
        hardLocked = true
      } else if (status.level === 'soft_warn') {
        softWarn = true
      }
      for (const r of status.reasons) {
        reasons.push(`[Company] ${r}`)
      }
    }
  } catch {
    if (anyHard) {
      return {
        hardLocked: true,
        softWarn: false,
        reasons: ['Budget ledger read failed; failing closed on configured hard cap.']
      }
    }
  }

  return { hardLocked, softWarn, reasons }
}

/** Async 3-layer hard-cap check used by Model Fabric Gateway & runtime dispatchers (supports non-bot Company checks). */
export async function checkBotLayeredBudgetLockReason(input: {
  bot?: Bot | null
  allBots?: readonly Bot[]
  listDepartments?: () => Promise<readonly PelagoDepartmentRecord[]>
  ledger?: PelagoModelLedgerStore | PelagoModelLedgerRemote
  now?: number
}): Promise<string | null> {
  let companyFailed = false
  let departmentsFailed = false
  const [companyPolicy, departments] = await Promise.all([
    readCompanyModelPolicy().catch(() => {
      companyFailed = true
      return null
    }),
    input.bot
      ? Promise.resolve(input.listDepartments?.() ?? []).catch(() => {
          departmentsFailed = true
          return [] as readonly PelagoDepartmentRecord[]
        })
      : Promise.resolve([] as readonly PelagoDepartmentRecord[])
  ])
  if (companyFailed) {
    return 'Company model policy unreadable; failing closed.'
  }
  const res = await evaluateLayeredBotBudgetStatus({
    bot: input.bot ?? null,
    companyPolicy,
    departments,
    departmentsUnavailable: departmentsFailed,
    allBots: input.allBots,
    ledger: input.ledger,
    now: input.now
  })
  return res.hardLocked ? res.reasons.join('; ') || 'Budget hard cap reached.' : null
}
