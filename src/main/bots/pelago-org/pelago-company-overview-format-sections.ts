// Per-section plain-language renderer for Company/Team Overview.
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import type { PelagoRoutableTier } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type {
  CompanyOverviewSnapshot,
  OverviewApprovalKind,
  OverviewDelegationBucket,
  OverviewFailureList,
  OverviewModelTierCount
} from './pelago-company-overview-types'

const APPROVAL_KIND_LABEL: Record<OverviewApprovalKind, string> = {
  approval: '审批',
  confirmation: '确认单',
  workflow_gate: '工作流程关口'
}

const TIER_LABEL: Record<PelagoRoutableTier, string> = {
  economy: '经济档',
  balanced: '均衡档',
  frontier: '旗舰档'
}

export type RenderedOverviewSection = {
  label: string
  command: string
  itemCount: number
  text: string
}

export function clipOverviewText(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length <= max ? clean : `${sliceAtCodeUnitLimit(clean, Math.max(1, max - 1))}…`
}

function formatWait(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) { return '不足1分钟' }
  const mins = Math.floor(Math.max(0, ms) / 60_000)
  if (mins < 1) { return '不足1分钟' }
  if (mins < 60) { return `${mins}分钟` }
  const hours = Math.floor(mins / 60)
  const remMins = mins % 60
  if (hours < 24) { return remMins > 0 ? `${hours}小时${remMins}分钟` : `${hours}小时` }
  const days = Math.floor(hours / 24)
  const remHours = hours % 24
  return remHours > 0 ? `${days}天${remHours}小时` : `${days}天`
}

const usd = (v: number): string => `$${Math.max(0, v).toFixed(2)}`

function formatDelegationBucketLines(
  label: string,
  bucket: OverviewDelegationBucket,
  maxItems: number,
  itemTextMax: number
): string[] {
  if (bucket.total === 0) { return [] }
  const shown = bucket.items.slice(0, maxItems)
  const lines = shown.map(
    (d) =>
      `- [${label}] ${clipOverviewText(d.assignee, 24)}：${clipOverviewText(d.title, itemTextMax)}（${d.delegationId}${d.detail ? `，${clipOverviewText(d.detail, 40)}` : ''}）`
  )
  const remaining = bucket.total - shown.length
  if (remaining > 0) {
    lines.push(`  ${label}：还有 ${remaining} 项，用 pelago bot delegation list --active 看`)
  }
  return lines
}

function formatFailureListLines(
  label: string,
  list: OverviewFailureList,
  overflowCommand: string,
  maxItems: number,
  itemTextMax: number
): string[] {
  if (list.total === 0) { return [] }
  const shown = list.items.slice(0, maxItems)
  const lines = shown.map((item) => {
    const times = item.times && item.times > 1 ? ` ×${item.times}` : ''
    return `- [${label}] ${clipOverviewText(item.name, 32)}${times}：${clipOverviewText(item.reason, itemTextMax)}（${item.id}，用 ${item.command} 看）`
  })
  const remaining = list.total - shown.length
  if (remaining > 0) {
    lines.push(`  ${label}失败：还有 ${remaining} 项，用 ${overflowCommand} 看`)
  }
  return lines
}

function renderApprovals(
  snapshot: CompanyOverviewSnapshot,
  maxItems: number,
  itemTextMax: number
): RenderedOverviewSection {
  const { approvals } = snapshot
  if (approvals.total === 0) {
    return { label: '待老板处理', command: 'pelago bot pipeline runs', itemCount: 0, text: '1. 待老板处理：正常' }
  }
  const shown = approvals.items.slice(0, maxItems)
  const parts: string[] = []
  if (approvals.counts.approval > 0) { parts.push(`审批 ${approvals.counts.approval}`) }
  if (approvals.counts.confirmation > 0) { parts.push(`确认单 ${approvals.counts.confirmation}`) }
  if (approvals.counts.workflow_gate > 0) { parts.push(`工作流程关口 ${approvals.counts.workflow_gate}`) }
  const lines = [
    `1. 待老板处理：共 ${approvals.total} 项（${parts.join('、')}；最久已等 ${formatWait(approvals.oldestWaitMs)}）`,
    ...shown.map(
      (item) =>
        `- [${APPROVAL_KIND_LABEL[item.kind]}] ${clipOverviewText(item.who, 24)}：${clipOverviewText(item.what, itemTextMax)}（编号 ${item.id}${item.command ? `，用 ${item.command} 看` : ''}）`
    )
  ]
  const remaining = approvals.total - shown.length
  const cmd = approvals.counts.workflow_gate > 0 ? 'pelago bot pipeline runs --status input-required' : 'pelago bot overview'
  if (remaining > 0) {
    lines.push(`  还有 ${remaining} 项，用 ${cmd} 看`)
  }
  return { label: '待老板处理', command: cmd, itemCount: approvals.total, text: lines.join('\n') }
}

function renderDelegations(
  snapshot: CompanyOverviewSnapshot,
  maxItems: number,
  itemTextMax: number
): RenderedOverviewSection {
  const { delegations } = snapshot
  const total =
    delegations.inProgress.total +
    delegations.overdue.total +
    delegations.awaitingAcceptance.total +
    delegations.failed.total +
    delegations.olderFailedCount
  if (total === 0) {
    return { label: '委派', command: 'pelago bot delegation list --active', itemCount: 0, text: '2. 委派：正常' }
  }
  const olderSuffix =
    delegations.olderFailedCount > 0 ? `（另有 ${delegations.olderFailedCount} 项更早的失败）` : ''
  const lines = [
    `2. 委派：进行中 ${delegations.inProgress.total}、超期未动 ${delegations.overdue.total}、等验收 ${delegations.awaitingAcceptance.total}、失败 ${delegations.failed.total}${olderSuffix}`,
    ...formatDelegationBucketLines('超期未动', delegations.overdue, maxItems, itemTextMax),
    ...formatDelegationBucketLines('失败', delegations.failed, maxItems, itemTextMax),
    ...formatDelegationBucketLines('等验收', delegations.awaitingAcceptance, maxItems, itemTextMax),
    ...formatDelegationBucketLines('进行中', delegations.inProgress, maxItems, itemTextMax)
  ]
  return { label: '委派', command: 'pelago bot delegation list --active', itemCount: total, text: lines.join('\n') }
}

function renderFailures(
  snapshot: CompanyOverviewSnapshot,
  maxItems: number,
  itemTextMax: number
): RenderedOverviewSection {
  const { failures24h } = snapshot
  const total =
    failures24h.automations.total + failures24h.eventRules.total + failures24h.workflows.total
  if (total === 0) {
    return {
      label: '近24小时失败',
      command: 'pelago automations runs',
      itemCount: 0,
      text: '3. 自动化/事件规则/工作流程（近24小时）：正常'
    }
  }
  const lines = [
    `3. 自动化/事件规则/工作流程（近24小时失败）：自动化 ${failures24h.automations.total}、事件规则 ${failures24h.eventRules.total}、工作流程 ${failures24h.workflows.total}`,
    ...formatFailureListLines('自动化', failures24h.automations, 'pelago automations runs', maxItems, itemTextMax),
    ...formatFailureListLines('事件规则', failures24h.eventRules, 'pelago event rules list', maxItems, itemTextMax),
    ...formatFailureListLines('工作流程', failures24h.workflows, 'pelago bot pipeline runs --status failed', maxItems, itemTextMax)
  ]
  return { label: '近24小时失败', command: 'pelago automations runs', itemCount: total, text: lines.join('\n') }
}

function renderCompanyTools(
  snapshot: CompanyOverviewSnapshot,
  maxItems: number,
  itemTextMax: number
): RenderedOverviewSection {
  const { companyTools } = snapshot
  if (companyTools.total === 0) {
    return { label: '公司工具', command: 'pelago bot vault list', itemCount: 0, text: '4. 公司工具：正常' }
  }
  const shown = companyTools.items.slice(0, maxItems)
  const lines = [
    `4. 公司工具：${companyTools.total} 个用不了`,
    ...shown.map(
      (tool) => `- ${clipOverviewText(tool.name, 36)}：${clipOverviewText(tool.reason, itemTextMax)}（${tool.id}，用 pelago bot vault list 看）`
    )
  ]
  const remaining = companyTools.total - shown.length
  if (remaining > 0) {
    lines.push(`  还有 ${remaining} 项，用 pelago bot vault list 看`)
  }
  return { label: '公司工具', command: 'pelago bot vault list', itemCount: companyTools.total, text: lines.join('\n') }
}

const formatHealthyTier = (t: OverviewModelTierCount): string =>
  t.total === 0 ? `${TIER_LABEL[t.tier]}没有模型` : `${TIER_LABEL[t.tier]} ${t.healthy}`

const formatTierHealth = (t: OverviewModelTierCount): string =>
  t.total === 0 ? `${TIER_LABEL[t.tier]}没有模型` : `${TIER_LABEL[t.tier]} 健康 ${t.healthy}/不健康 ${t.unhealthy}`

function renderModels(
  snapshot: CompanyOverviewSnapshot,
  maxItems: number
): RenderedOverviewSection {
  const { models } = snapshot
  const tierList = [models.tiers.economy, models.tiers.balanced, models.tiers.frontier]
  if (models.totalUnhealthy === 0 && models.unusableTotal === 0) {
    const text =
      models.totalHealthy === 0
        ? `5. 模型：${tierList.map((t) => `${TIER_LABEL[t.tier]}没有模型`).join('；')}`
        : `5. 模型：正常（${tierList.map(formatHealthyTier).join('、')}）`
    return { label: '模型', command: 'pelago bot model catalog --all', itemCount: 0, text }
  }
  const shown = models.unusable.slice(0, maxItems)
  const lines = [
    `5. 模型：${tierList.map(formatTierHealth).join('；')}`,
    ...shown.map(
      (m) => `- 不可用 ${clipOverviewText(m.label, 36)}：${m.reason}（${clipOverviewText(m.key, 56)}，用 pelago bot model catalog --all 看）`
    )
  ]
  const remaining = models.unusableTotal - shown.length
  if (remaining > 0) {
    lines.push(`  还有 ${remaining} 项，用 pelago bot model catalog --all 看`)
  }
  return { label: '模型', command: 'pelago bot model catalog --all', itemCount: Math.max(1, models.unusableTotal), text: lines.join('\n') }
}

function renderSpend(snapshot: CompanyOverviewSnapshot): RenderedOverviewSection {
  const { spend } = snapshot
  const budgetParts = spend.budgets.map((item) => {
    const periodLabel = item.period === 'daily' ? '日预算' : '周预算'
    const tag = item.reached ? '，已达上限' : ''
    return `${item.scopeLabel}${periodLabel}剩余 ${usd(item.remainingUsd)} / ${usd(item.limitUsd)}${tag}`
  })
  const budgetText = budgetParts.length > 0 ? budgetParts.join('；') : '没有设预算'
  return {
    label: '花费',
    command: 'pelago bot model catalog',
    itemCount: 1,
    text: `6. 花费：今日 ${usd(spend.todayUsd)}，昨日 ${usd(spend.yesterdayUsd)}；${budgetText}`
  }
}

function renderEmployees(
  snapshot: CompanyOverviewSnapshot,
  maxItems: number
): RenderedOverviewSection {
  const { employees } = snapshot
  const total = employees.pausedTotal + employees.busyTotal
  if (total === 0) {
    return { label: '员工', command: 'pelago bot list', itemCount: 0, text: '7. 员工：正常' }
  }
  const shownPaused = employees.paused.slice(0, maxItems)
  const shownBusy = employees.busy.slice(0, maxItems)
  const lines = [
    `7. 员工：暂停 ${employees.pausedTotal} 人、正在忙 ${employees.busyTotal} 人`,
    ...shownPaused.map(
      (emp) => `- [暂停] ${clipOverviewText(emp.name, 32)}（${emp.botId}，用 pelago bot inspect --bot ${emp.botId} 看）`
    )
  ]
  const remPaused = employees.pausedTotal - shownPaused.length
  if (remPaused > 0) {
    lines.push(`  已暂停员工：还有 ${remPaused} 项，用 pelago bot list 看`)
  }
  for (const emp of shownBusy) {
    lines.push(`- [正在忙] ${clipOverviewText(emp.name, 32)}（${emp.botId}${emp.taskRef ? `，${emp.taskRef}` : ''}）`)
  }
  const remBusy = employees.busyTotal - shownBusy.length
  if (remBusy > 0) {
    lines.push(`  正在忙员工：还有 ${remBusy} 项，用 pelago bot list 看`)
  }
  return { label: '员工', command: 'pelago bot list', itemCount: total, text: lines.join('\n') }
}

export function renderOverviewSections(
  snapshot: CompanyOverviewSnapshot,
  maxItems: number,
  itemTextMax: number
): RenderedOverviewSection[] {
  return [
    renderApprovals(snapshot, maxItems, itemTextMax),
    renderDelegations(snapshot, maxItems, itemTextMax),
    renderFailures(snapshot, maxItems, itemTextMax),
    renderCompanyTools(snapshot, maxItems, itemTextMax),
    renderModels(snapshot, maxItems),
    renderSpend(snapshot),
    renderEmployees(snapshot, maxItems)
  ]
}
