// 4000-char progressive formatter for Company/Team Overview (trims examples first, then sections,
// while guaranteeing any unread-source warning is never truncated away).
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import type { PelagoDigestLocale } from '../../../shared/ztc-bots/pelago-operating-digest-rpc'
import {
  COMPANY_OVERVIEW_COPY,
  fillOverviewCopy,
  pickOverviewPlural
} from './pelago-company-overview-copy'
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
  itemTextMax: number,
  locale: PelagoDigestLocale
): RenderedOverviewSection[] {
  const sections: RenderedOverviewSection[] = [
    renderApprovals(snapshot, maxItems, itemTextMax, locale),
    renderDelegations(snapshot, maxItems, itemTextMax, locale),
    renderFailures(snapshot, maxItems, itemTextMax, locale),
    renderCompanyTools(snapshot, maxItems, itemTextMax, locale),
    renderModels(snapshot, maxItems, locale),
    renderSpend(snapshot, locale),
    renderEmployees(snapshot, maxItems, locale)
  ]
  const restartCheck = renderRestartCheck(snapshot, maxItems, itemTextMax, locale)
  if (restartCheck) {
    sections.push(restartCheck)
  }
  return sections
}

export function formatCompanyOverview(
  snapshot: CompanyOverviewSnapshot,
  maxChars: number = COMPANY_OVERVIEW_MAX_CHARS,
  locale: PelagoDigestLocale = snapshot.locale ?? 'en'
): string {
  const limit = Math.max(120, Math.floor(maxChars))
  const copy = COMPANY_OVERVIEW_COPY[locale].format
  const header =
    snapshot.scope === 'company'
      ? copy.headerCompany
      : fillOverviewCopy(
          pickOverviewPlural(snapshot.subordinateCount, copy.headerTeamOne, copy.headerTeamOther),
          {
            name: clipOverviewText(snapshot.callerName, 32),
            count: snapshot.subordinateCount
          }
        )

  // Stage 1: progressively trim examples before dropping any section.
  let smallestSections: RenderedOverviewSection[] = []
  for (const [maxItems, itemTextMax] of EXAMPLE_TRIM_PASSES) {
    const sections = renderAllSections(snapshot, maxItems, itemTextMax, locale)
    smallestSections = sections
    const candidate = [header, ...sections.map((s) => s.text)].join('\n')
    if (candidate.length <= limit) {
      return candidate
    }
  }

  // Stage 2: drop lowest-priority sections from the end, preserving any dropped unread notices in the footer.
  for (let keep = smallestSections.length - 1; keep >= 1; keep -= 1) {
    const kept = smallestSections.slice(0, keep)
    const dropped = smallestSections.slice(keep)
    const droppedItems = dropped.reduce((sum, s) => sum + Math.max(1, s.itemCount), 0)
    const commands = [...new Set(dropped.map((s) => s.command))].slice(0, 2).join(copy.commandOrSep)
    const droppedUnread = dropped.filter((s) => s.hasUnread)
    const unreadNote =
      droppedUnread.length > 0
        ? fillOverviewCopy(copy.omittedUnreadNote, {
            labels: droppedUnread.map((s) => s.label).join(copy.listSep)
          })
        : ''
    const footer = fillOverviewCopy(
      pickOverviewPlural(droppedItems, copy.omittedFooterOne, copy.omittedFooterOther),
      {
        dropped: dropped.map((s) => s.label).join(copy.listSep),
        unreadNote,
        count: droppedItems,
        commands
      }
    )
    const candidate = [header, ...kept.map((s) => s.text), footer].join('\n')
    if (candidate.length <= limit) {
      return candidate
    }
  }

  const totalItems = smallestSections.reduce((sum, s) => sum + Math.max(1, s.itemCount), 0)
  const unreadSections = smallestSections.filter((s) => s.hasUnread)
  if (unreadSections.length > 0) {
    const unreadNames = unreadSections.map((s) => s.label).join(copy.listSep)
    const candidates = [
      fillOverviewCopy(
        pickOverviewPlural(totalItems, copy.stage3UnreadNamedOne, copy.stage3UnreadNamedOther),
        { header, unread: unreadNames, count: totalItems }
      ),
      fillOverviewCopy(
        pickOverviewPlural(totalItems, copy.stage3UnreadGenericOne, copy.stage3UnreadGenericOther),
        { header, count: totalItems }
      ),
      fillOverviewCopy(copy.stage3UnreadMinimal, { header: clipOverviewText(header, 40) })
    ]
    for (const candidate of candidates) {
      if (candidate.length <= limit) {
        return candidate
      }
    }
  }

  const fallback = fillOverviewCopy(
    pickOverviewPlural(totalItems, copy.stage3FallbackOne, copy.stage3FallbackOther),
    { header, count: totalItems }
  )
  return fallback.length <= limit ? fallback : sliceAtCodeUnitLimit(fallback, limit)
}
