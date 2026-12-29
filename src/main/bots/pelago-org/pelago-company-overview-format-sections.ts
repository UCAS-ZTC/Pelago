// Plain-language renderers for Approvals, Delegations, and 24h Failures sections.
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import type {
  CompanyOverviewSnapshot,
  OverviewApprovalKind,
  OverviewDelegationBucket,
  OverviewFailureList
} from './pelago-company-overview-types'

const APPROVAL_KIND_LABEL: Record<OverviewApprovalKind, string> = {
  approval: '审批',
  confirmation: '确认单',
  workflow_gate: '工作流程关口'
}

export type RenderedOverviewSection = {
  label: string
  command: string
  itemCount: number
  hasUnread: boolean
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

export function renderApprovals(
  snapshot: CompanyOverviewSnapshot,
  maxItems: number,
  itemTextMax: number
): RenderedOverviewSection {
  const { approvals } = snapshot
  const unread = approvals.unreadLabels ?? []
  if (approvals.allUnread) {
    return {
      label: '待老板处理',
      command: 'pelago bot pipeline runs',
      itemCount: 1,
      hasUnread: true,
      text: '1. 待老板处理：没读到，稍后再问一次'
    }
  }
  if (approvals.total === 0) {
    if (unread.length > 0) {
      return {
        label: '待老板处理',
        command: 'pelago bot pipeline runs',
        itemCount: 1,
        hasUnread: true,
        text: `1. 待老板处理：${unread.join('、')}没读到，其他没有待处理项`
      }
    }
    return {
      label: '待老板处理',
      command: 'pelago bot pipeline runs',
      itemCount: 0,
      hasUnread: false,
      text: '1. 待老板处理：正常'
    }
  }
  const shown = approvals.items.slice(0, maxItems)
  const parts: string[] = []
  if (approvals.counts.approval > 0) { parts.push(`审批 ${approvals.counts.approval}`) }
  if (approvals.counts.confirmation > 0) { parts.push(`确认单 ${approvals.counts.confirmation}`) }
  if (approvals.counts.workflow_gate > 0) { parts.push(`工作流程关口 ${approvals.counts.workflow_gate}`) }
  const summary = `共 ${approvals.total} 项（${parts.join('、')}；最久已等 ${formatWait(approvals.oldestWaitMs)}）`
  const heading =
    unread.length > 0
      ? `1. 待老板处理：${unread.join('、')}没读到；已读到 ${summary}`
      : `1. 待老板处理：${summary}`
  const lines = [
    heading,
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
  return {
    label: '待老板处理',
    command: cmd,
    itemCount: approvals.total,
    hasUnread: unread.length > 0,
    text: lines.join('\n')
  }
}

export function renderDelegations(
  snapshot: CompanyOverviewSnapshot,
  maxItems: number,
  itemTextMax: number
): RenderedOverviewSection {
  const { delegations } = snapshot
  if (delegations.allUnread) {
    return {
      label: '委派',
      command: 'pelago bot delegation list --active',
      itemCount: 1,
      hasUnread: true,
      text: '2. 委派：没读到，稍后再问一次'
    }
  }
  const total =
    delegations.inProgress.total +
    delegations.overdue.total +
    delegations.awaitingAcceptance.total +
    delegations.failed.total +
    delegations.olderFailedCount
  if (total === 0) {
    return {
      label: '委派',
      command: 'pelago bot delegation list --active',
      itemCount: 0,
      hasUnread: false,
      text: '2. 委派：正常'
    }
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
  return {
    label: '委派',
    command: 'pelago bot delegation list --active',
    itemCount: total,
    hasUnread: false,
    text: lines.join('\n')
  }
}

export function renderFailures(
  snapshot: CompanyOverviewSnapshot,
  maxItems: number,
  itemTextMax: number
): RenderedOverviewSection {
  const { failures24h } = snapshot
  const unread = failures24h.unreadLabels ?? []
  if (failures24h.allUnread) {
    return {
      label: '近24小时失败',
      command: 'pelago automations runs',
      itemCount: 1,
      hasUnread: true,
      text: '3. 自动化/事件规则/工作流程（近24小时）：没读到，稍后再问一次'
    }
  }
  const total =
    failures24h.automations.total + failures24h.eventRules.total + failures24h.workflows.total
  if (total === 0) {
    if (unread.length > 0) {
      return {
        label: '近24小时失败',
        command: 'pelago automations runs',
        itemCount: 1,
        hasUnread: true,
        text: `3. 自动化/事件规则/工作流程（近24小时）：${unread.join('、')}没读到，其他没有失败`
      }
    }
    return {
      label: '近24小时失败',
      command: 'pelago automations runs',
      itemCount: 0,
      hasUnread: false,
      text: '3. 自动化/事件规则/工作流程（近24小时）：正常'
    }
  }
  const countsText = `自动化 ${failures24h.automations.total}、事件规则 ${failures24h.eventRules.total}、工作流程 ${failures24h.workflows.total}`
  const heading =
    unread.length > 0
      ? `3. 自动化/事件规则/工作流程（近24小时失败）：${unread.join('、')}没读到；已读到 ${countsText}`
      : `3. 自动化/事件规则/工作流程（近24小时失败）：${countsText}`
  const lines = [
    heading,
    ...formatFailureListLines('自动化', failures24h.automations, 'pelago automations runs', maxItems, itemTextMax),
    ...formatFailureListLines('事件规则', failures24h.eventRules, 'pelago event rules list', maxItems, itemTextMax),
    ...formatFailureListLines('工作流程', failures24h.workflows, 'pelago bot pipeline runs --status failed', maxItems, itemTextMax)
  ]
  return {
    label: '近24小时失败',
    command: 'pelago automations runs',
    itemCount: total,
    hasUnread: unread.length > 0,
    text: lines.join('\n')
  }
}
