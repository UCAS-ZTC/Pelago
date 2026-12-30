// Spend and budget reader for Company/Team Overview with explicit unread tracking.
// Treats a not-yet-created model ledger DB or model-policy.json as genuinely empty ($0 / no budget),
// while surfacing read/parse errors as unread instead of silent zeros.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoModelBudget } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoDigestLocale } from '../../../shared/ztc-bots/pelago-operating-digest-rpc'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { botsRootFolder } from '../bot-home'
import { pelagoModelLedgerStoreFile } from '../db-worker/pelago-model-ledger-ops'
import { collectDepartmentSubtreeIds } from '../pelago-model-routing/pelago-layered-budget'
import {
  computeDepartmentTotalsFromSnapshot,
  type ModelLedgerSpendTotals
} from '../pelago-model-routing/pelago-model-ledger-schema'
import { getHostModelLedgerRemote } from '../pelago-model-routing/pelago-model-ledger-store'
import { readCompanyModelPolicyStrict } from '../pelago-model-routing/pelago-model-registry-store'
import { COMPANY_OVERVIEW_COPY } from './pelago-company-overview-copy'
import {
  readAsyncSource,
  readSyncSource,
  type CollectCompanyOverviewDeps
} from './pelago-company-overview-sources'
import type { OverviewBudgetRemaining, OverviewSpendSection } from './pelago-company-overview-types'
import { checkDbFilePresence } from './pelago-operating-digest-context'

const DAY_MS = 24 * 60 * 60 * 1000
const ZERO_SPEND_TOTALS: ModelLedgerSpendTotals = { dailyUsd: 0, weeklyUsd: 0, dailyQuotaUnits: 0 }
const roundUsd = (v: number): number => Math.round(Math.max(0, v) * 10_000) / 10_000

function startOfLocalDayMs(now: number): number {
  const date = new Date(now)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

function collectBudgetItems(
  scopeLabel: string,
  budget: PelagoModelBudget | undefined,
  totals: ModelLedgerSpendTotals
): OverviewBudgetRemaining[] {
  if (!budget) { return [] }
  const out: OverviewBudgetRemaining[] = []
  const dailyLimit = budget.dailyHardUsd ?? budget.dailySoftUsd
  if (dailyLimit !== undefined) {
    out.push({
      scopeLabel,
      period: 'daily',
      spentUsd: roundUsd(totals.dailyUsd),
      limitUsd: dailyLimit,
      remainingUsd: roundUsd(Math.max(0, dailyLimit - totals.dailyUsd)),
      reached: totals.dailyUsd >= dailyLimit
    })
  }
  const weeklyLimit = budget.weeklyHardUsd ?? budget.weeklySoftUsd
  if (weeklyLimit !== undefined) {
    out.push({
      scopeLabel,
      period: 'weekly',
      spentUsd: roundUsd(totals.weeklyUsd),
      limitUsd: weeklyLimit,
      remainingUsd: roundUsd(Math.max(0, weeklyLimit - totals.weeklyUsd)),
      reached: totals.weeklyUsd >= weeklyLimit
    })
  }
  return out
}

export async function readSpendSection(input: {
  isCompanyWide: boolean
  callerBot: Bot
  subordinateIds: ReadonlySet<string>
  departments: readonly PelagoDepartmentRecord[]
  departmentsUnread: boolean
  now: number
  locale: PelagoDigestLocale
  runtime: OrcaRuntimeService
  deps: CollectCompanyOverviewDeps
}): Promise<OverviewSpendSection> {
  const copy = COMPANY_OVERVIEW_COPY[input.locale]
  const anchor = startOfLocalDayMs(input.now) + DAY_MS
  const policyRead = input.isCompanyWide
    ? await readAsyncSource(() =>
        input.deps.readCompanyPolicy ? input.deps.readCompanyPolicy() : readCompanyModelPolicyStrict()
      )
    : ({ ok: true, value: null } as const)

  let ledgerMissing = false
  let ledgerPresenceFailed = false
  if (!input.deps.readLedger) {
    const presenceRead = await readAsyncSource(() =>
      checkDbFilePresence(pelagoModelLedgerStoreFile(botsRootFolder()))
    )
    if (!presenceRead.ok) {
      ledgerPresenceFailed = true
    } else if (presenceRead.value === 'missing') {
      ledgerMissing = true
    }
  }

  const ledgerRead = ledgerPresenceFailed
    ? ({ ok: false } as const)
    : ledgerMissing
      ? ({ ok: true, value: null } as const)
      : readSyncSource(
          () =>
            input.deps.readLedger?.() ??
            input.runtime.pelagoModelLedger ??
            getHostModelLedgerRemote()
        )

  type UsageSummary = Awaited<ReturnType<ReturnType<typeof getHostModelLedgerRemote>['summarizeUsage']>>
  const emptyUsage = { measuredCostUsd: 0, estimatedCostUsd: 0, byBot: [] } as unknown as UsageSummary

  const [todayRead, twoDayRead] = !ledgerRead.ok
    ? ([{ ok: false }, { ok: false }] as const)
    : ledgerRead.value === null
      ? ([{ ok: true, value: emptyUsage }, { ok: true, value: emptyUsage }] as const)
      : await Promise.all([
          readAsyncSource(() =>
            ledgerRead.value!.summarizeUsage({ windowDays: 1, scope: 'company', now: anchor })
          ),
          readAsyncSource(() =>
            ledgerRead.value!.summarizeUsage({ windowDays: 2, scope: 'company', now: anchor })
          )
        ])

  const sumScope = (summary: UsageSummary): number => {
    if (input.isCompanyWide) {
      return roundUsd(summary.measuredCostUsd + summary.estimatedCostUsd)
    }
    return roundUsd(
      summary.byBot
        .filter((row) => input.subordinateIds.has(row.botId))
        .reduce((acc, row) => acc + row.measuredCostUsd + row.estimatedCostUsd, 0)
    )
  }

  const todayUnread = !todayRead.ok
  const yesterdayUnread = !todayRead.ok || !twoDayRead.ok
  const todayUsd = todayRead.ok ? sumScope(todayRead.value) : 0
  const yesterdayUsd =
    todayRead.ok && twoDayRead.ok ? roundUsd(Math.max(0, sumScope(twoDayRead.value) - todayUsd)) : 0

  const budgets: OverviewBudgetRemaining[] = []
  let budgetUnreadLabel: string | undefined

  if (input.isCompanyWide) {
    if (!policyRead.ok) {
      budgetUnreadLabel = copy.unreadLabels.companyBudgetSettings
    } else if (policyRead.value?.budget) {
      if (!ledgerRead.ok) {
        budgetUnreadLabel = copy.unreadLabels.budgetSpentTotals
      } else if (ledgerRead.value === null) {
        budgets.push(
          ...collectBudgetItems(copy.builder.companyBudgetScope, policyRead.value.budget, ZERO_SPEND_TOTALS)
        )
      } else {
        const totalsRead = await readAsyncSource(() => ledgerRead.value!.readCompanySpendTotals(input.now))
        if (totalsRead.ok) {
          budgets.push(
            ...collectBudgetItems(copy.builder.companyBudgetScope, policyRead.value.budget, totalsRead.value)
          )
        } else {
          budgetUnreadLabel = copy.unreadLabels.budgetSpentTotals
        }
      }
    }
  } else if (input.departmentsUnread) {
    budgetUnreadLabel = copy.unreadLabels.departmentBudgetInfo
  } else {
    const headedDepts = input.departments.filter(
      (dept) => dept.headBotId === input.callerBot.id && Boolean(dept.modelPolicy?.budget)
    )
    if (headedDepts.length > 0) {
      if (!ledgerRead.ok) {
        budgetUnreadLabel = copy.unreadLabels.budgetSpentTotals
      } else if (ledgerRead.value === null) {
        for (const dept of headedDepts) {
          budgets.push(...collectBudgetItems(dept.name, dept.modelPolicy?.budget, ZERO_SPEND_TOTALS))
        }
      } else {
        const snapRead = await readAsyncSource(() => ledgerRead.value!.readAllSpendTotalsSnapshot(input.now))
        if (snapRead.ok) {
          const subList = [...input.subordinateIds]
          for (const dept of headedDepts) {
            const totals = computeDepartmentTotalsFromSnapshot(
              snapRead.value,
              collectDepartmentSubtreeIds(input.departments, dept.deptId),
              subList
            )
            budgets.push(...collectBudgetItems(dept.name, dept.modelPolicy?.budget, totals))
          }
        } else {
          budgetUnreadLabel = copy.unreadLabels.budgetSpentTotals
        }
      }
    }
  }

  const allUnread = todayUnread && yesterdayUnread && Boolean(budgetUnreadLabel)
  return {
    todayUsd,
    yesterdayUsd,
    budgets,
    ...(todayUnread ? { todayUnread: true } : {}),
    ...(yesterdayUnread ? { yesterdayUnread: true } : {}),
    ...(budgetUnreadLabel ? { budgetUnreadLabel } : {}),
    ...(allUnread ? { allUnread: true } : {})
  }
}
