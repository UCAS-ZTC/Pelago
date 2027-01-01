// Plain-language renderers for Approvals and Delegations sections (plus re-export of 24h Failures).
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import type { PelagoDigestLocale } from '../../../shared/ztc-bots/pelago-operating-digest-rpc'
import {
  COMPANY_OVERVIEW_COPY,
  fillOverviewCopy,
  formatOverviewDuration,
  pickOverviewPlural,
  type CompanyOverviewCopy
} from './pelago-company-overview-copy'
import type {
  CompanyOverviewSnapshot,
  OverviewApprovalKind,
  OverviewDelegationBucket
} from './pelago-company-overview-types'

export { renderFailures } from './pelago-company-overview-format-failures'

export type RenderedOverviewSection = {
  label: string
  command: string
  itemCount: number
  hasUnread: boolean
  text: string
}

export function clipOverviewText(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length <= max ? clean : `${sliceAtCodeUnitLimit(clean, Math.max(1, max - 1))}\u2026`
}

function approvalKindLabel(kind: OverviewApprovalKind, copy: CompanyOverviewCopy['approvals']): string {
  if (kind === 'approval') { return copy.kindApproval }
  if (kind === 'confirmation') { return copy.kindConfirmation }
  return copy.kindWorkflowGate
}

function formatDelegationBucketLines(
  bucketLabel: string,
  bucket: OverviewDelegationBucket,
  maxItems: number,
  itemTextMax: number,
  copy: CompanyOverviewCopy['delegations']
): string[] {
  if (bucket.total === 0) { return [] }
  const shown = bucket.items.slice(0, maxItems)
  const lines = shown.map((d) => {
    const base = {
      bucket: bucketLabel,
      assignee: clipOverviewText(d.assignee, 24),
      title: clipOverviewText(d.title, itemTextMax),
      id: d.delegationId
    }
    return d.detail
      ? fillOverviewCopy(copy.itemLineWithDetail, { ...base, detail: clipOverviewText(d.detail, 90) })
      : fillOverviewCopy(copy.itemLine, base)
  })
  const remaining = bucket.total - shown.length
  if (remaining > 0) {
    lines.push(
      fillOverviewCopy(pickOverviewPlural(remaining, copy.bucketMoreOne, copy.bucketMoreOther), {
        bucket: bucketLabel,
        count: remaining
      })
    )
  }
  return lines
}

export function renderApprovals(
  snapshot: CompanyOverviewSnapshot,
  maxItems: number,
  itemTextMax: number,
  locale: PelagoDigestLocale = snapshot.locale ?? 'en'
): RenderedOverviewSection {
  const { approvals } = snapshot
  const root = COMPANY_OVERVIEW_COPY[locale]
  const copy = root.approvals
  const sep = root.format.listSep
  const unread = approvals.unreadLabels ?? []
  if (approvals.allUnread) {
    return {
      label: copy.label,
      command: 'pelago bot pipeline runs',
      itemCount: 1,
      hasUnread: true,
      text: copy.allUnread
    }
  }
  if (approvals.total === 0) {
    if (unread.length > 0) {
      return {
        label: copy.label,
        command: 'pelago bot pipeline runs',
        itemCount: 1,
        hasUnread: true,
        text: fillOverviewCopy(copy.noneWithUnread, { unread: unread.join(sep) })
      }
    }
    return {
      label: copy.label,
      command: 'pelago bot pipeline runs',
      itemCount: 0,
      hasUnread: false,
      text: copy.normal
    }
  }
  const shown = approvals.items.slice(0, maxItems)
  const parts: string[] = []
  if (approvals.counts.approval > 0) {
    parts.push(
      fillOverviewCopy(
        pickOverviewPlural(approvals.counts.approval, copy.countApprovalOne, copy.countApprovalOther),
        { count: approvals.counts.approval }
      )
    )
  }
  if (approvals.counts.confirmation > 0) {
    parts.push(
      fillOverviewCopy(
        pickOverviewPlural(
          approvals.counts.confirmation,
          copy.countConfirmationOne,
          copy.countConfirmationOther
        ),
        { count: approvals.counts.confirmation }
      )
    )
  }
  if (approvals.counts.workflow_gate > 0) {
    parts.push(
      fillOverviewCopy(
        pickOverviewPlural(
          approvals.counts.workflow_gate,
          copy.countWorkflowGateOne,
          copy.countWorkflowGateOther
        ),
        { count: approvals.counts.workflow_gate }
      )
    )
  }
  const summary = fillOverviewCopy(
    pickOverviewPlural(approvals.total, copy.summaryOne, copy.summaryOther),
    {
      total: approvals.total,
      parts: parts.join(sep),
      wait: formatOverviewDuration(approvals.oldestWaitMs, locale)
    }
  )
  const heading =
    unread.length > 0
      ? fillOverviewCopy(copy.headingWithUnread, { unread: unread.join(sep), summary })
      : fillOverviewCopy(copy.heading, { summary })
  const lines = [
    heading,
    ...shown.map((item) => {
      const base = {
        kind: approvalKindLabel(item.kind, copy),
        who: clipOverviewText(item.who, 24),
        what: clipOverviewText(item.what, itemTextMax),
        id: item.id
      }
      return item.command
        ? fillOverviewCopy(copy.itemLineWithCmd, { ...base, command: item.command })
        : fillOverviewCopy(copy.itemLine, base)
    })
  ]
  const remaining = approvals.total - shown.length
  const cmd =
    approvals.counts.workflow_gate > 0
      ? 'pelago bot pipeline runs --status input-required'
      : 'pelago bot overview'
  if (remaining > 0) {
    lines.push(
      fillOverviewCopy(pickOverviewPlural(remaining, copy.moreOne, copy.moreOther), {
        count: remaining,
        command: cmd
      })
    )
  }
  return {
    label: copy.label,
    command: cmd,
    itemCount: approvals.total,
    hasUnread: unread.length > 0,
    text: lines.join('\n')
  }
}

export function renderDelegations(
  snapshot: CompanyOverviewSnapshot,
  maxItems: number,
  itemTextMax: number,
  locale: PelagoDigestLocale = snapshot.locale ?? 'en'
): RenderedOverviewSection {
  const { delegations } = snapshot
  const copy = COMPANY_OVERVIEW_COPY[locale].delegations
  if (delegations.allUnread) {
    return {
      label: copy.label,
      command: 'pelago bot delegation list --active',
      itemCount: 1,
      hasUnread: true,
      text: copy.allUnread
    }
  }
  const toResume = delegations.toResume ?? { total: 0, items: [] }
  const total =
    delegations.inProgress.total +
    toResume.total +
    delegations.overdue.total +
    delegations.awaitingAcceptance.total +
    delegations.failed.total +
    delegations.olderFailedCount
  if (total === 0) {
    return {
      label: copy.label,
      command: 'pelago bot delegation list --active',
      itemCount: 0,
      hasUnread: false,
      text: copy.normal
    }
  }
  const older =
    delegations.olderFailedCount > 0
      ? fillOverviewCopy(
          pickOverviewPlural(delegations.olderFailedCount, copy.olderFailedOne, copy.olderFailedOther),
          { count: delegations.olderFailedCount }
        )
      : ''
  const lines = [
    fillOverviewCopy(copy.heading, {
      inProgress: delegations.inProgress.total,
      overdue: delegations.overdue.total,
      awaiting: delegations.awaitingAcceptance.total,
      failed: delegations.failed.total,
      toResume: toResume.total > 0 ? fillOverviewCopy(copy.headingToResume, { count: toResume.total }) : '',
      older
    }),
    ...formatDelegationBucketLines(copy.bucketOverdue, delegations.overdue, maxItems, itemTextMax, copy),
    ...formatDelegationBucketLines(copy.bucketToResume, toResume, maxItems, itemTextMax, copy),
    ...formatDelegationBucketLines(copy.bucketFailed, delegations.failed, maxItems, itemTextMax, copy),
    ...formatDelegationBucketLines(
      copy.bucketAwaiting,
      delegations.awaitingAcceptance,
      maxItems,
      itemTextMax,
      copy
    ),
    ...formatDelegationBucketLines(
      copy.bucketInProgress,
      delegations.inProgress,
      maxItems,
      itemTextMax,
      copy
    )
  ]
  return {
    label: copy.label,
    command: 'pelago bot delegation list --active',
    itemCount: total,
    hasUnread: false,
    text: lines.join('\n')
  }
}
