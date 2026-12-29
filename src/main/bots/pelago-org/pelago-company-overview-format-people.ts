// Plain-language renderers for Employees and Restart Self-Check sections.
import type { PelagoDigestLocale } from '../../../shared/ztc-bots/pelago-operating-digest-rpc'
import {
  COMPANY_OVERVIEW_COPY,
  fillOverviewCopy,
  pickOverviewPlural
} from './pelago-company-overview-copy'
import {
  clipOverviewText,
  type RenderedOverviewSection
} from './pelago-company-overview-format-sections'
import type { CompanyOverviewSnapshot } from './pelago-company-overview-types'

export function renderEmployees(
  snapshot: CompanyOverviewSnapshot,
  maxItems: number,
  locale: PelagoDigestLocale = snapshot.locale ?? 'en'
): RenderedOverviewSection {
  const { employees } = snapshot
  const root = COMPANY_OVERVIEW_COPY[locale]
  const copy = root.employees
  const sep = root.format.listSep
  const unread = employees.unreadLabels ?? []
  if (employees.allUnread) {
    return {
      label: copy.label,
      command: 'pelago bot list',
      itemCount: 1,
      hasUnread: true,
      text: copy.allUnread
    }
  }
  const total = employees.pausedTotal + employees.busyTotal
  if (total === 0) {
    if (unread.length > 0) {
      return {
        label: copy.label,
        command: 'pelago bot list',
        itemCount: 1,
        hasUnread: true,
        text: fillOverviewCopy(copy.noneWithUnread, { unread: unread.join(sep) })
      }
    }
    return {
      label: copy.label,
      command: 'pelago bot list',
      itemCount: 0,
      hasUnread: false,
      text: copy.normal
    }
  }
  const shownPaused = employees.paused.slice(0, maxItems)
  const shownBusy = employees.busy.slice(0, maxItems)
  const heading =
    unread.length > 0
      ? fillOverviewCopy(copy.headingWithUnread, {
          unread: unread.join(sep),
          paused: employees.pausedTotal,
          busy: employees.busyTotal
        })
      : fillOverviewCopy(copy.heading, { paused: employees.pausedTotal, busy: employees.busyTotal })
  const lines = [
    heading,
    ...shownPaused.map((emp) =>
      fillOverviewCopy(copy.pausedLine, { name: clipOverviewText(emp.name, 32), botId: emp.botId })
    )
  ]
  const remPaused = employees.pausedTotal - shownPaused.length
  if (remPaused > 0) {
    lines.push(
      fillOverviewCopy(pickOverviewPlural(remPaused, copy.pausedMoreOne, copy.pausedMoreOther), {
        count: remPaused
      })
    )
  }
  for (const emp of shownBusy) {
    const base = { name: clipOverviewText(emp.name, 32), botId: emp.botId }
    lines.push(
      emp.taskRef
        ? fillOverviewCopy(copy.busyLineWithRef, { ...base, taskRef: emp.taskRef })
        : fillOverviewCopy(copy.busyLine, base)
    )
  }
  const remBusy = employees.busyTotal - shownBusy.length
  if (remBusy > 0) {
    lines.push(
      fillOverviewCopy(pickOverviewPlural(remBusy, copy.busyMoreOne, copy.busyMoreOther), {
        count: remBusy
      })
    )
  }
  return {
    label: copy.label,
    command: 'pelago bot list',
    itemCount: total,
    hasUnread: unread.length > 0,
    text: lines.join('\n')
  }
}

export function renderRestartCheck(
  snapshot: CompanyOverviewSnapshot,
  maxItems: number,
  itemTextMax: number,
  locale: PelagoDigestLocale = snapshot.locale ?? 'en'
): RenderedOverviewSection | null {
  const rc = snapshot.restartCheck
  if (!rc || rc.status === 'clean') {
    return null
  }
  const root = COMPANY_OVERVIEW_COPY[locale]
  const copy = root.restartCheck
  const sep = root.format.listSep
  if (rc.status === 'unread') {
    return {
      label: copy.label,
      command: 'pelago bot overview',
      itemCount: 1,
      hasUnread: true,
      text: copy.unread
    }
  }
  if (rc.status === 'pending') {
    return {
      label: copy.label,
      command: 'pelago bot overview',
      itemCount: 1,
      hasUnread: false,
      text: copy.pending
    }
  }
  if (rc.status === 'incomplete') {
    const text =
      rc.uncheckedLabels.length > 0
        ? fillOverviewCopy(copy.incompleteNamed, { unchecked: rc.uncheckedLabels.join(sep) })
        : copy.incompleteGeneric
    return {
      label: copy.label,
      command: 'pelago bot overview',
      itemCount: 1,
      hasUnread: false,
      text
    }
  }
  const shown = rc.items.slice(0, Math.min(3, maxItems))
  const uncheckedSuffix =
    rc.uncheckedLabels.length > 0
      ? fillOverviewCopy(copy.uncheckedSuffix, { unchecked: rc.uncheckedLabels.join(sep) })
      : ''
  const lines = [
    fillOverviewCopy(pickOverviewPlural(rc.total, copy.issuesHeadingOne, copy.issuesHeadingOther), {
      count: rc.total,
      uncheckedSuffix
    }),
    ...shown.map((item) =>
      fillOverviewCopy(copy.itemLine, {
        subject: clipOverviewText(item.subject, 48),
        problem: clipOverviewText(item.problem, itemTextMax),
        whereToFix: item.whereToFix
      })
    )
  ]
  const remaining = rc.total - shown.length
  if (remaining > 0) {
    lines.push(
      fillOverviewCopy(pickOverviewPlural(remaining, copy.moreOne, copy.moreOther), { count: remaining })
    )
  }
  return {
    label: copy.label,
    command: 'pelago bot overview',
    itemCount: rc.total,
    hasUnread: false,
    text: lines.join('\n')
  }
}
