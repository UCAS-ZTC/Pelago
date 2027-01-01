// Trilingual (en / zh / zh-Hant) plain-language copy table and template helpers for Company/Team Overview.
import type { PelagoCompanyToolProblem } from '../../../shared/ztc-bots/pelago-company-tool'
import type { PelagoDigestLocale } from '../../../shared/ztc-bots/pelago-operating-digest-rpc'
import { COMPANY_OVERVIEW_COPY_EN } from './pelago-company-overview-copy-en'
import { COMPANY_OVERVIEW_COPY_ZH } from './pelago-company-overview-copy-zh'
import { COMPANY_OVERVIEW_COPY_ZH_HANT } from './pelago-company-overview-copy-zh-hant'

export type CompanyOverviewCopy = {
  errors: {
    ownerTurnOnly: string
    activeEmployeeOnly: string
    managerOnly: string
  }
  unreadLabels: {
    proposals: string
    externalCliAsks: string
    workflowDrafts: string
    workflowGates: string
    workflowList: string
    automationsList: string
    automationRuns: string
    automationFailureEvents: string
    eventRulesList: string
    eventRuleRuns: string
    workflowRuns: string
    companyTools: string
    departmentOwnership: string
    departmentInfo: string
    delegationBusyState: string
    employeeBusyState: string
    delegations: string
    models: string
    companyBudgetSettings: string
    budgetSpentTotals: string
    departmentBudgetInfo: string
  }
  builder: {
    systemName: string
    workflowPlanWhat: string
    silentPrefix: string
    executionFailed: string
    ruleCircuitBroken: string
    ruleTriggerFailed: string
    toolReasonWithDetail: string
    modelUnauthenticated: string
    modelRateLimited: string
    modelNotInstalled: string
    modelNoTools: string
    modelUnavailable: string
    busyDelegationRef: string
    busyWorking: string
    companyBudgetScope: string
    ownerWaitTarget: string
    waitingOnName: string
  }
  toolProblems: Readonly<Record<PelagoCompanyToolProblem, string>>
  duration: {
    underOneMinute: string
    minutesOne: string
    minutesOther: string
    hoursOnlyOne: string
    hoursOnlyOther: string
    hoursMinutes: string
    daysOnlyOne: string
    daysOnlyOther: string
    daysHours: string
  }
  format: {
    listSep: string
    commandOrSep: string
    headerCompany: string
    headerTeamOne: string
    headerTeamOther: string
    omittedUnreadNote: string
    omittedFooterOne: string
    omittedFooterOther: string
    stage3UnreadNamedOne: string
    stage3UnreadNamedOther: string
    stage3UnreadGenericOne: string
    stage3UnreadGenericOther: string
    stage3UnreadMinimal: string
    stage3FallbackOne: string
    stage3FallbackOther: string
  }
  approvals: {
    label: string
    kindApproval: string
    kindConfirmation: string
    kindWorkflowGate: string
    countApprovalOne: string
    countApprovalOther: string
    countConfirmationOne: string
    countConfirmationOther: string
    countWorkflowGateOne: string
    countWorkflowGateOther: string
    allUnread: string
    noneWithUnread: string
    normal: string
    summaryOne: string
    summaryOther: string
    heading: string
    headingWithUnread: string
    itemLine: string
    itemLineWithCmd: string
    moreOne: string
    moreOther: string
  }
  delegations: {
    label: string
    allUnread: string
    normal: string
    olderFailedOne: string
    olderFailedOther: string
    heading: string
    headingToResume: string
    bucketToResume: string
    bucketOverdue: string
    bucketFailed: string
    bucketAwaiting: string
    bucketInProgress: string
    itemLine: string
    itemLineWithDetail: string
    bucketMoreOne: string
    bucketMoreOther: string
  }
  failures: {
    label: string
    allUnread: string
    noneWithUnread: string
    normal: string
    countAutomationOne: string
    countAutomationOther: string
    countRuleOne: string
    countRuleOther: string
    countWorkflowOne: string
    countWorkflowOther: string
    heading: string
    headingWithUnread: string
    kindAutomation: string
    kindEventRule: string
    kindWorkflow: string
    itemLine: string
    listMoreOne: string
    listMoreOther: string
  }
  tools: {
    label: string
    allUnread: string
    noneWithUnread: string
    normal: string
    headingOne: string
    headingOther: string
    headingWithUnreadOne: string
    headingWithUnreadOther: string
    itemLine: string
    moreOne: string
    moreOther: string
  }
  models: {
    label: string
    tierEconomy: string
    tierBalanced: string
    tierFrontier: string
    allUnread: string
    tierNoModels: string
    tierHealthy: string
    tierHealth: string
    tierSep: string
    noneConfigured: string
    normal: string
    heading: string
    unusableLine: string
    moreOne: string
    moreOther: string
  }
  spend: {
    label: string
    allUnread: string
    usageBothUnread: string
    usageYesterdayUnread: string
    usageBoth: string
    periodDaily: string
    periodWeekly: string
    limitReachedTag: string
    budgetItem: string
    budgetSep: string
    budgetUnread: string
    noBudget: string
    line: string
  }
  employees: {
    label: string
    allUnread: string
    noneWithUnread: string
    normal: string
    heading: string
    headingWithUnread: string
    pausedLine: string
    pausedMoreOne: string
    pausedMoreOther: string
    busyLine: string
    busyLineWithRef: string
    busyMoreOne: string
    busyMoreOther: string
  }
  restartCheck: {
    label: string
    unread: string
    pending: string
    incompleteNamed: string
    incompleteGeneric: string
    uncheckedSuffix: string
    issuesHeadingOne: string
    issuesHeadingOther: string
    itemLine: string
    moreOne: string
    moreOther: string
  }
}

export const COMPANY_OVERVIEW_COPY: Readonly<Record<PelagoDigestLocale, CompanyOverviewCopy>> = {
  en: COMPANY_OVERVIEW_COPY_EN,
  zh: COMPANY_OVERVIEW_COPY_ZH,
  'zh-Hant': COMPANY_OVERVIEW_COPY_ZH_HANT
}

export function fillOverviewCopy(
  template: string,
  values: Readonly<Record<string, string | number>>
): string {
  return template.replace(/\{\{(\w+)\}\}/g, (slot, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : slot
  )
}

export function pickOverviewPlural(count: number, one: string, other: string): string {
  return count === 1 ? one : other
}

export function formatOverviewDuration(
  ms: number | null,
  locale: PelagoDigestLocale,
  options: { minimumOneMinute?: boolean } = {}
): string {
  const { duration } = COMPANY_OVERVIEW_COPY[locale]
  if (ms === null || !Number.isFinite(ms)) {
    return options.minimumOneMinute
      ? fillOverviewCopy(duration.minutesOne, { n: 1 })
      : duration.underOneMinute
  }
  const rawMins = Math.floor(Math.max(0, ms) / 60_000)
  if (!options.minimumOneMinute && rawMins < 1) {
    return duration.underOneMinute
  }
  const mins = options.minimumOneMinute ? Math.max(1, rawMins) : rawMins
  if (mins < 60) {
    return fillOverviewCopy(pickOverviewPlural(mins, duration.minutesOne, duration.minutesOther), {
      n: mins
    })
  }
  const hours = Math.floor(mins / 60)
  const remMins = mins % 60
  if (hours < 24) {
    return remMins > 0
      ? fillOverviewCopy(duration.hoursMinutes, { h: hours, m: remMins })
      : fillOverviewCopy(pickOverviewPlural(hours, duration.hoursOnlyOne, duration.hoursOnlyOther), {
          h: hours
        })
  }
  const days = Math.floor(hours / 24)
  const remHours = hours % 24
  return remHours > 0
    ? fillOverviewCopy(duration.daysHours, { d: days, h: remHours })
    : fillOverviewCopy(pickOverviewPlural(days, duration.daysOnlyOne, duration.daysOnlyOther), {
        d: days
      })
}
