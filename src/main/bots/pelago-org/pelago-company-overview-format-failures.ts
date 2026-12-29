// Plain-language renderer for the 24h Automations / Event rules / Workflows failures section.
import type { PelagoDigestLocale } from '../../../shared/ztc-bots/pelago-operating-digest-rpc'
import {
  COMPANY_OVERVIEW_COPY,
  fillOverviewCopy,
  pickOverviewPlural,
  type CompanyOverviewCopy
} from './pelago-company-overview-copy'
import {
  clipOverviewText,
  type RenderedOverviewSection
} from './pelago-company-overview-format-sections'
import type { CompanyOverviewSnapshot, OverviewFailureList } from './pelago-company-overview-types'

function formatFailureListLines(
  kindLabel: string,
  list: OverviewFailureList,
  overflowCommand: string,
  maxItems: number,
  itemTextMax: number,
  copy: CompanyOverviewCopy['failures']
): string[] {
  if (list.total === 0) { return [] }
  const shown = list.items.slice(0, maxItems)
  const lines = shown.map((item) =>
    fillOverviewCopy(copy.itemLine, {
      kind: kindLabel,
      name: clipOverviewText(item.name, 32),
      times: item.times && item.times > 1 ? ` \u00d7${item.times}` : '',
      reason: clipOverviewText(item.reason, itemTextMax),
      id: item.id,
      command: item.command
    })
  )
  const remaining = list.total - shown.length
  if (remaining > 0) {
    lines.push(
      fillOverviewCopy(pickOverviewPlural(remaining, copy.listMoreOne, copy.listMoreOther), {
        kind: kindLabel,
        count: remaining,
        command: overflowCommand
      })
    )
  }
  return lines
}

export function renderFailures(
  snapshot: CompanyOverviewSnapshot,
  maxItems: number,
  itemTextMax: number,
  locale: PelagoDigestLocale = snapshot.locale ?? 'en'
): RenderedOverviewSection {
  const { failures24h } = snapshot
  const root = COMPANY_OVERVIEW_COPY[locale]
  const copy = root.failures
  const sep = root.format.listSep
  const unread = failures24h.unreadLabels ?? []
  if (failures24h.allUnread) {
    return {
      label: copy.label,
      command: 'pelago automations runs',
      itemCount: 1,
      hasUnread: true,
      text: copy.allUnread
    }
  }
  const total =
    failures24h.automations.total + failures24h.eventRules.total + failures24h.workflows.total
  if (total === 0) {
    if (unread.length > 0) {
      return {
        label: copy.label,
        command: 'pelago automations runs',
        itemCount: 1,
        hasUnread: true,
        text: fillOverviewCopy(copy.noneWithUnread, { unread: unread.join(sep) })
      }
    }
    return {
      label: copy.label,
      command: 'pelago automations runs',
      itemCount: 0,
      hasUnread: false,
      text: copy.normal
    }
  }
  const counts = [
    fillOverviewCopy(
      pickOverviewPlural(failures24h.automations.total, copy.countAutomationOne, copy.countAutomationOther),
      { count: failures24h.automations.total }
    ),
    fillOverviewCopy(
      pickOverviewPlural(failures24h.eventRules.total, copy.countRuleOne, copy.countRuleOther),
      { count: failures24h.eventRules.total }
    ),
    fillOverviewCopy(
      pickOverviewPlural(failures24h.workflows.total, copy.countWorkflowOne, copy.countWorkflowOther),
      { count: failures24h.workflows.total }
    )
  ].join(sep)
  const heading =
    unread.length > 0
      ? fillOverviewCopy(copy.headingWithUnread, { unread: unread.join(sep), counts })
      : fillOverviewCopy(copy.heading, { counts })
  const lines = [
    heading,
    ...formatFailureListLines(
      copy.kindAutomation,
      failures24h.automations,
      'pelago automations runs',
      maxItems,
      itemTextMax,
      copy
    ),
    ...formatFailureListLines(
      copy.kindEventRule,
      failures24h.eventRules,
      'pelago event rules list',
      maxItems,
      itemTextMax,
      copy
    ),
    ...formatFailureListLines(
      copy.kindWorkflow,
      failures24h.workflows,
      'pelago bot pipeline runs --status failed',
      maxItems,
      itemTextMax,
      copy
    )
  ]
  return {
    label: copy.label,
    command: 'pelago automations runs',
    itemCount: total,
    hasUnread: unread.length > 0,
    text: lines.join('\n')
  }
}
