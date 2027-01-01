// Structured types for the single-call host company/team status overview.
import type { PelagoRoutableTier } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoDigestLocale } from '../../../shared/ztc-bots/pelago-operating-digest-rpc'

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

export type OverviewSectionUnread = {
  unreadLabels?: readonly string[]
  allUnread?: boolean
}

export type OverviewApprovalsSection = OverviewSectionUnread & {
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

export type OverviewDelegationsSection = OverviewSectionUnread & {
  inProgress: OverviewDelegationBucket
  /** Cut off by the end of the app; the owner can have them resumed. */
  toResume?: OverviewDelegationBucket
  overdue: OverviewDelegationBucket
  awaitingAcceptance: OverviewDelegationBucket
  failed: OverviewDelegationBucket
  olderFailedCount: number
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

export type OverviewFailures24hSection = OverviewSectionUnread & {
  automations: OverviewFailureList
  eventRules: OverviewFailureList
  workflows: OverviewFailureList
}

export type OverviewBrokenToolItem = {
  id: string
  name: string
  reason: string
}

export type OverviewCompanyToolsSection = OverviewSectionUnread & {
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

export type OverviewModelsSection = OverviewSectionUnread & {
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

export type OverviewSpendSection = {
  todayUsd: number
  yesterdayUsd: number
  budgets: OverviewBudgetRemaining[]
  todayUnread?: boolean
  yesterdayUnread?: boolean
  budgetUnreadLabel?: string
  allUnread?: boolean
}

export type OverviewEmployeeItem = {
  botId: string
  name: string
  taskRef?: string
}

export type OverviewEmployeesSection = OverviewSectionUnread & {
  pausedTotal: number
  paused: OverviewEmployeeItem[]
  busyTotal: number
  busy: OverviewEmployeeItem[]
}

export type OverviewRestartCheckItem = {
  id: string
  subject: string
  problem: string
  whereToFix: string
}

export type OverviewRestartCheckSection = {
  status: 'clean' | 'pending' | 'incomplete' | 'issues' | 'unread'
  total: number
  items: OverviewRestartCheckItem[]
  uncheckedLabels: readonly string[]
}

export type CompanyOverviewSnapshot = {
  generatedAt: number
  locale?: PelagoDigestLocale
  scope: CompanyOverviewScopeKind
  callerBotId: string
  callerName: string
  subordinateCount: number
  approvals: OverviewApprovalsSection
  delegations: OverviewDelegationsSection
  failures24h: OverviewFailures24hSection
  companyTools: OverviewCompanyToolsSection
  models: OverviewModelsSection
  spend: OverviewSpendSection
  employees: OverviewEmployeesSection
  restartCheck?: OverviewRestartCheckSection
}

export type CompanyOverviewResult = {
  text: string
  snapshot: CompanyOverviewSnapshot
}
