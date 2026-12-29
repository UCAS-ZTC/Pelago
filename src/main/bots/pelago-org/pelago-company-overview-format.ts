// 4000-char progressive formatter for Company/Team Overview (trims examples first, then sections,
// while guaranteeing any "没读到" warning is never truncated away).
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import {
  renderCompanyTools,
  renderEmployees,
  renderModels,
  renderRestartCheck,
  renderSpend
} from './pelago-company-overview-format-ops'
import {
  clipOverviewText,
  renderApprovals,
  renderDelegations,
  renderFailures,
  type RenderedOverviewSection
} from './pelago-company-overview-format-sections'
import type { CompanyOverviewSnapshot } from './pelago-company-overview-types'

export const COMPANY_OVERVIEW_MAX_CHARS = 4_000

const EXAMPLE_TRIM_PASSES: readonly [maxItems: number, itemTextMax: number][] = [
  [5, 80],
  [3, 64],
  [2, 52],
  [1, 44],
  [0, 36]
]

function renderAllSections(
  snapshot: CompanyOverviewSnapshot,
  maxItems: number,
  itemTextMax: number
): RenderedOverviewSection[] {
  const sections: RenderedOverviewSection[] = [
    renderApprovals(snapshot, maxItems, itemTextMax),
    renderDelegations(snapshot, maxItems, itemTextMax),
    renderFailures(snapshot, maxItems, itemTextMax),
    renderCompanyTools(snapshot, maxItems, itemTextMax),
    renderModels(snapshot, maxItems),
    renderSpend(snapshot),
    renderEmployees(snapshot, maxItems)
  ]
  const restartCheck = renderRestartCheck(snapshot, maxItems, itemTextMax)
  if (restartCheck) {
    sections.push(restartCheck)
  }
  return sections
}

export function formatCompanyOverview(
  snapshot: CompanyOverviewSnapshot,
  maxChars: number = COMPANY_OVERVIEW_MAX_CHARS
): string {
  const limit = Math.max(120, Math.floor(maxChars))
  const header =
    snapshot.scope === 'company'
      ? '公司态势总览（全公司）'
      : `团队态势总览（${clipOverviewText(snapshot.callerName, 32)} 下属范围，${snapshot.subordinateCount} 人）`

  // Stage 1: progressively trim examples before dropping any section.
  let smallestSections: RenderedOverviewSection[] = []
  for (const [maxItems, itemTextMax] of EXAMPLE_TRIM_PASSES) {
    const sections = renderAllSections(snapshot, maxItems, itemTextMax)
    smallestSections = sections
    const candidate = [header, ...sections.map((s) => s.text)].join('\n')
    if (candidate.length <= limit) {
      return candidate
    }
  }

  // Stage 2: drop lowest-priority sections from the end, preserving any dropped "没读到" notices in the footer.
  for (let keep = smallestSections.length - 1; keep >= 1; keep -= 1) {
    const kept = smallestSections.slice(0, keep)
    const dropped = smallestSections.slice(keep)
    const droppedItems = dropped.reduce((sum, s) => sum + Math.max(1, s.itemCount), 0)
    const commands = [...new Set(dropped.map((s) => s.command))].slice(0, 2).join(' 或 ')
    const droppedUnread = dropped.filter((s) => s.hasUnread)
    const unreadNote =
      droppedUnread.length > 0 ? `（其中${droppedUnread.map((s) => s.label).join('、')}没读到）` : ''
    const footer = `已省略 ${dropped.map((s) => s.label).join('、')}${unreadNote}：还有 ${droppedItems} 项，用 ${commands} 看`
    const candidate = [header, ...kept.map((s) => s.text), footer].join('\n')
    if (candidate.length <= limit) {
      return candidate
    }
  }

  const totalItems = smallestSections.reduce((sum, s) => sum + Math.max(1, s.itemCount), 0)
  const unreadSections = smallestSections.filter((s) => s.hasUnread)
  if (unreadSections.length > 0) {
    const unreadNames = unreadSections.map((s) => s.label).join('、')
    const candidates = [
      `${header}\n${unreadNames}没读到；还有 ${totalItems} 项，用 pelago bot overview 看`,
      `${header}\n部分数据没读到；还有 ${totalItems} 项，用 pelago bot overview 看`,
      `${clipOverviewText(header, 40)}\n部分数据没读到，用 pelago bot overview 看`
    ]
    for (const candidate of candidates) {
      if (candidate.length <= limit) {
        return candidate
      }
    }
  }

  const fallback = `${header}\n还有 ${totalItems} 项，用 pelago bot overview 看`
  return fallback.length <= limit ? fallback : sliceAtCodeUnitLimit(fallback, limit)
}
