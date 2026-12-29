// Plain-language renderers for Company Tools, Models, Spend, Employees, and Restart Self-Check sections.
import type { PelagoRoutableTier } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import {
  clipOverviewText,
  type RenderedOverviewSection
} from './pelago-company-overview-format-sections'
import type {
  CompanyOverviewSnapshot,
  OverviewModelTierCount
} from './pelago-company-overview-types'

const TIER_LABEL: Record<PelagoRoutableTier, string> = {
  economy: '经济档',
  balanced: '均衡档',
  frontier: '旗舰档'
}

const usd = (v: number): string => `$${Math.max(0, v).toFixed(2)}`

const formatHealthyTier = (t: OverviewModelTierCount): string =>
  t.total === 0 ? `${TIER_LABEL[t.tier]}没有模型` : `${TIER_LABEL[t.tier]} ${t.healthy}`

const formatTierHealth = (t: OverviewModelTierCount): string =>
  t.total === 0 ? `${TIER_LABEL[t.tier]}没有模型` : `${TIER_LABEL[t.tier]} 健康 ${t.healthy}/不健康 ${t.unhealthy}`

export function renderCompanyTools(
  snapshot: CompanyOverviewSnapshot,
  maxItems: number,
  itemTextMax: number
): RenderedOverviewSection {
  const { companyTools } = snapshot
  const unread = companyTools.unreadLabels ?? []
  if (companyTools.allUnread) {
    return {
      label: '公司工具',
      command: 'pelago bot vault list',
      itemCount: 1,
      hasUnread: true,
      text: '4. 公司工具：没读到，稍后再问一次'
    }
  }
  if (companyTools.total === 0) {
    if (unread.length > 0) {
      return {
        label: '公司工具',
        command: 'pelago bot vault list',
        itemCount: 1,
        hasUnread: true,
        text: `4. 公司工具：${unread.join('、')}没读到，其他可见工具没有故障`
      }
    }
    return {
      label: '公司工具',
      command: 'pelago bot vault list',
      itemCount: 0,
      hasUnread: false,
      text: '4. 公司工具：正常'
    }
  }
  const shown = companyTools.items.slice(0, maxItems)
  const heading =
    unread.length > 0
      ? `4. 公司工具：${unread.join('、')}没读到；已读到 ${companyTools.total} 个用不了`
      : `4. 公司工具：${companyTools.total} 个用不了`
  const lines = [
    heading,
    ...shown.map(
      (tool) => `- ${clipOverviewText(tool.name, 36)}：${clipOverviewText(tool.reason, itemTextMax)}（${tool.id}，用 pelago bot vault list 看）`
    )
  ]
  const remaining = companyTools.total - shown.length
  if (remaining > 0) {
    lines.push(`  还有 ${remaining} 项，用 pelago bot vault list 看`)
  }
  return {
    label: '公司工具',
    command: 'pelago bot vault list',
    itemCount: companyTools.total,
    hasUnread: unread.length > 0,
    text: lines.join('\n')
  }
}

export function renderModels(
  snapshot: CompanyOverviewSnapshot,
  maxItems: number
): RenderedOverviewSection {
  const { models } = snapshot
  if (models.allUnread) {
    return {
      label: '模型',
      command: 'pelago bot model catalog --all',
      itemCount: 1,
      hasUnread: true,
      text: '5. 模型：没读到，稍后再问一次'
    }
  }
  const tierList = [models.tiers.economy, models.tiers.balanced, models.tiers.frontier]
  if (models.totalUnhealthy === 0 && models.unusableTotal === 0) {
    const text =
      models.totalHealthy === 0
        ? `5. 模型：${tierList.map((t) => `${TIER_LABEL[t.tier]}没有模型`).join('；')}`
        : `5. 模型：正常（${tierList.map(formatHealthyTier).join('、')}）`
    return {
      label: '模型',
      command: 'pelago bot model catalog --all',
      itemCount: 0,
      hasUnread: false,
      text
    }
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
  return {
    label: '模型',
    command: 'pelago bot model catalog --all',
    itemCount: Math.max(1, models.unusableTotal),
    hasUnread: false,
    text: lines.join('\n')
  }
}

export function renderSpend(snapshot: CompanyOverviewSnapshot): RenderedOverviewSection {
  const { spend } = snapshot
  if (spend.allUnread) {
    return {
      label: '花费',
      command: 'pelago bot model catalog',
      itemCount: 1,
      hasUnread: true,
      text: '6. 花费：没读到，稍后再问一次'
    }
  }
  const hasUnread = Boolean(spend.todayUnread || spend.yesterdayUnread || spend.budgetUnreadLabel)
  const usageText =
    spend.todayUnread && spend.yesterdayUnread
      ? '今日和昨日花费没读到'
      : spend.yesterdayUnread
        ? `今日 ${usd(spend.todayUsd)}，昨日花费没读到`
        : `今日 ${usd(spend.todayUsd)}，昨日 ${usd(spend.yesterdayUsd)}`
  const budgetParts = spend.budgets.map((item) => {
    const periodLabel = item.period === 'daily' ? '日预算' : '周预算'
    const tag = item.reached ? '，已达上限' : ''
    return `${item.scopeLabel}${periodLabel}剩余 ${usd(item.remainingUsd)} / ${usd(item.limitUsd)}${tag}`
  })
  const budgetText = spend.budgetUnreadLabel
    ? `${spend.budgetUnreadLabel}没读到`
    : budgetParts.length > 0
      ? budgetParts.join('；')
      : '没有设预算'
  return {
    label: '花费',
    command: 'pelago bot model catalog',
    itemCount: 1,
    hasUnread,
    text: `6. 花费：${usageText}；${budgetText}`
  }
}

export function renderEmployees(
  snapshot: CompanyOverviewSnapshot,
  maxItems: number
): RenderedOverviewSection {
  const { employees } = snapshot
  const unread = employees.unreadLabels ?? []
  if (employees.allUnread) {
    return {
      label: '员工',
      command: 'pelago bot list',
      itemCount: 1,
      hasUnread: true,
      text: '7. 员工：没读到，稍后再问一次'
    }
  }
  const total = employees.pausedTotal + employees.busyTotal
  if (total === 0) {
    if (unread.length > 0) {
      return {
        label: '员工',
        command: 'pelago bot list',
        itemCount: 1,
        hasUnread: true,
        text: `7. 员工：${unread.join('、')}没读到，其余没有暂停或在忙`
      }
    }
    return {
      label: '员工',
      command: 'pelago bot list',
      itemCount: 0,
      hasUnread: false,
      text: '7. 员工：正常'
    }
  }
  const shownPaused = employees.paused.slice(0, maxItems)
  const shownBusy = employees.busy.slice(0, maxItems)
  const heading =
    unread.length > 0
      ? `7. 员工：${unread.join('、')}没读到；已读到 暂停 ${employees.pausedTotal} 人、正在忙 ${employees.busyTotal} 人`
      : `7. 员工：暂停 ${employees.pausedTotal} 人、正在忙 ${employees.busyTotal} 人`
  const lines = [
    heading,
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
  return {
    label: '员工',
    command: 'pelago bot list',
    itemCount: total,
    hasUnread: unread.length > 0,
    text: lines.join('\n')
  }
}

export function renderRestartCheck(
  snapshot: CompanyOverviewSnapshot,
  maxItems: number,
  itemTextMax: number
): RenderedOverviewSection | null {
  const rc = snapshot.restartCheck
  if (!rc || rc.status === 'clean') {
    return null
  }
  if (rc.status === 'unread') {
    return {
      label: '重启后发现的问题',
      command: 'pelago bot overview',
      itemCount: 1,
      hasUnread: true,
      text: '8. 重启后发现的问题：重启自检结果没读到，稍后再问一次'
    }
  }
  if (rc.status === 'pending') {
    return {
      label: '重启后发现的问题',
      command: 'pelago bot overview',
      itemCount: 1,
      hasUnread: false,
      text: '8. 重启后发现的问题：重启自检还没跑完'
    }
  }
  if (rc.status === 'incomplete') {
    const text =
      rc.uncheckedLabels.length > 0
        ? `8. 重启后发现的问题：${rc.uncheckedLabels.join('、')}没查成，其余没有发现问题`
        : '8. 重启后发现的问题：部分检查没查成，稍后再问一次'
    return {
      label: '重启后发现的问题',
      command: 'pelago bot overview',
      itemCount: 1,
      hasUnread: false,
      text
    }
  }
  const shown = rc.items.slice(0, Math.min(3, maxItems))
  const uncheckedSuffix =
    rc.uncheckedLabels.length > 0 ? `（另：${rc.uncheckedLabels.join('、')}没查成）` : ''
  const lines = [
    `8. 重启后发现的问题：共 ${rc.total} 项${uncheckedSuffix}`,
    ...shown.map(
      (item) =>
        `- ${clipOverviewText(item.subject, 48)}：${clipOverviewText(item.problem, itemTextMax)}（${item.whereToFix}）`
    )
  ]
  const remaining = rc.total - shown.length
  if (remaining > 0) {
    lines.push(`  还有 ${remaining} 项，去首页「需要你处理」看`)
  }
  return {
    label: '重启后发现的问题',
    command: 'pelago bot overview',
    itemCount: rc.total,
    hasUnread: false,
    text: lines.join('\n')
  }
}
