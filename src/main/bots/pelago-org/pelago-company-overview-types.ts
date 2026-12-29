// Structured types for the single-call host company/team status overview.
import type { PelagoRoutableTier } from '../../../shared/ztc-bots/pelago-model-registry-schema'

export type CompanyOverviewScopeKind = 'company' | 'team'

export type OverviewApprovalKind = 'approval' | 'confirmation' | 'workflow_gate'

export type OverviewApprovalItem = {
  id: string
  kind: OverviewApprovalKind
  who: string
  what: string
  createdAt: number
  command?: string
}

export type OverviewApprovalsSection =
  | { restricted: true }
  | {
      restricted: false
      total: number
      counts: Record<OverviewApprovalKind, number>
      oldestWaitMs: number | null
      items: OverviewApprovalItem[]
    }

export type OverviewDelegationItem = {
  delegationId: string
  assignee: string
  title: string
  detail?: string
}

export type OverviewDelegationBucket = {
  total: number
  items: OverviewDelegationItem[]
}

export type OverviewDelegationsSection = {
  inProgress: OverviewDelegationBucket
  overdue: OverviewDelegationBucket
  awaitingAcceptance: OverviewDelegationBucket
  failed: OverviewDelegationBucket
}

export type OverviewFailureItem = {
  id: string
  name: string
  reason: string
  command: string
  times?: number
}

export type OverviewFailureList = {
  total: number
  items: OverviewFailureItem[]
}

export type OverviewFailures24hSection = {
  automations: OverviewFailureList
  eventRules: OverviewFailureList
  workflows: OverviewFailureList
}

export type OverviewBrokenToolItem = {
  id: string
  name: string
  reason: string
}

export type OverviewCompanyToolsSection = {
  total: number
  items: OverviewBrokenToolItem[]
}

export type OverviewModelTierCount = {
  tier: PelagoRoutableTier
  healthy: number
  unhealthy: number
  total: number
}

export type OverviewUnusableModelItem = {
  key: string
  label: string
  tier: PelagoRoutableTier
  reason: string
}

export type OverviewModelsSection = {
  tiers: Record<PelagoRoutableTier, OverviewModelTierCount>
  totalHealthy: number
  totalUnhealthy: number
  unusableTotal: number
  unusable: OverviewUnusableModelItem[]
}

export type OverviewBudgetRemaining = {
  scopeLabel: string
  period: 'daily' | 'weekly'
  spentUsd: number
  limitUsd: number
  remainingUsd: number
  reached: boolean
}

export type OverviewSpendSection =
  | { restricted: true }
  | {
      restricted: false
      todayUsd: number
      yesterdayUsd: number
      budgets: OverviewBudgetRemaining[]
    }

export type OverviewEmployeeItem = {
  botId: string
  name: string
  taskRef?: string
}

export type OverviewEmployeesSection = {
  pausedTotal: number
  paused: OverviewEmployeeItem[]
  busyTotal: number
  busy: OverviewEmployeeItem[]
}

export type CompanyOverviewSnapshot = {
  generatedAt: number
  scope: CompanyOverviewScopeKind
  callerBotId: string
  callerName: string
  subordinateCount: number
  actsForOwner: boolean
  approvals: OverviewApprovalsSection
  delegations: OverviewDelegationsSection
  failures24h: OverviewFailures24hSection
  companyTools: OverviewCompanyToolsSection
  models: OverviewModelsSection
  spend: OverviewSpendSection
  employees: OverviewEmployeesSection
}

export type CompanyOverviewResult = {
  text: string
  snapshot: CompanyOverviewSnapshot
}
