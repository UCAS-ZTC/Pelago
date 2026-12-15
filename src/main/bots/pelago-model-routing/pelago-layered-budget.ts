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
import { evaluateBotBudgetStatus } from './pelago-model-budget'
import { getHostModelLedgerStore, type PelagoModelLedgerStore } from './pelago-model-ledger-store'
import { readCompanyModelPolicy } from './pelago-model-registry-store'

export type LayeredBudgetCheckResult = {
  hardLocked: boolean
  softWarn: boolean
  reasons: string[]
}

export const DEFAULT_INFLIGHT_RESERVE_USD = 0.05

const inFlightQuotaByScope = new Map<string, number>()
const inFlightUsdByScope = new Map<string, number>()

function incScope(map: Map<string, number>, key: string, delta: number): void {
  const next = Math.max(0, (map.get(key) ?? 0) + delta)
  if (next < 1e-9) {
    map.delete(key)
  } else {
    map.set(key, next)
  }
}

/** Tracks an in-flight upstream request (quota + estimated USD reserve) so concurrent bursts cannot overshoot hard caps. */
export function trackInFlightBudgetRequest(
  botId?: string,
  options?: { estimatedUsd?: number; quotaUnits?: number }
): () => void {
  const quotaDelta =
    typeof options?.quotaUnits === 'number' &&
    Number.isFinite(options.quotaUnits) &&
    options.quotaUnits >= 0
      ? options.quotaUnits
      : 1
  const usdDelta =
    typeof options?.estimatedUsd === 'number' &&
    Number.isFinite(options.estimatedUsd) &&
    options.estimatedUsd >= 0
      ? options.estimatedUsd
      : DEFAULT_INFLIGHT_RESERVE_USD
  const keys = botId ? ['company', `bot:${botId}`] : ['company']
  for (const k of keys) {
    incScope(inFlightQuotaByScope, k, quotaDelta)
    incScope(inFlightUsdByScope, k, usdDelta)
  }
  let released = false
  return () => {
    if (released) {
      return
    }
    released = true
    for (const k of keys) {
      incScope(inFlightQuotaByScope, k, -quotaDelta)
      incScope(inFlightUsdByScope, k, -usdDelta)
    }
  }
}

function inFlightQuotaFor(key: string): number {
  return inFlightQuotaByScope.get(key) ?? 0
}

function inFlightUsdFor(key: string): number {
  return inFlightUsdByScope.get(key) ?? 0
}

function withInFlight(
  totals: { dailyUsd: number; weeklyUsd: number; dailyQuotaUnits: number },
  extraQuota: number,
  extraUsd: number
) {
  if (extraQuota <= 0 && extraUsd <= 0) {
    return totals
  }
  return {
    dailyUsd: Math.round((totals.dailyUsd + extraUsd) * 1_000_000) / 1_000_000,
    weeklyUsd: Math.round((totals.weeklyUsd + extraUsd) * 1_000_000) / 1_000_000,
    dailyQuotaUnits: Math.round((totals.dailyQuotaUnits + extraQuota) * 100) / 100
  }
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

/** Evaluates Bot individual + Department subtree aggregate + Company aggregate budgets in one pass. */
export function evaluateLayeredBotBudgetStatus(input: {
  bot?: Bot | null
  companyPolicy?: PelagoModelPolicy | null
  departments?: readonly PelagoDepartmentRecord[]
  departmentsUnavailable?: boolean
  allBots?: readonly Bot[]
  effectiveBudget?: PelagoModelBudget
  ledger?: PelagoModelLedgerStore
  now?: number
}): LayeredBudgetCheckResult {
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

  let store: PelagoModelLedgerStore
  try {
    store = input.ledger ?? getHostModelLedgerStore()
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
    if (bot && hasAnyCap(botBudget)) {
      const totals = withInFlight(
        store.readBotSpendTotals(bot.id, now),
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
      const totals = withInFlight(
        store.readDepartmentSpendTotals(subtreeIds, now, memberBotIds),
        extraQuota,
        extraUsd
      )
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
      const totals = withInFlight(
        store.readCompanySpendTotals(now),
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
  ledger?: PelagoModelLedgerStore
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
  const res = evaluateLayeredBotBudgetStatus({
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
