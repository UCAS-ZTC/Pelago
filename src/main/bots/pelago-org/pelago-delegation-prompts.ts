// Prompt builders for Pelago hierarchical directives, auto-harvested reports, batches, and escalations.
import type { Bot } from '../../../shared/bot-types'
import { fenceQuotedText, inlineUntrusted } from '../../../shared/quoted-text-fence'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import { BOT_ORCA_CLI } from '../bot-preamble'

export function buildPelagoDirectivePrompt(
  record: PelagoDelegationRecord,
  issuer: Bot | null
): string {
  const issuerLabel = issuer
    ? `${inlineUntrusted(issuer.name)} (${inlineUntrusted(normalizeBotOrg(issuer).title ?? normalizeBotOrg(issuer).role)})`
    : 'Your Human Owner'
  return [
    `[Pelago Directive · Delegation ${record.delegationId} · From: ${issuerLabel}]`,
    `Title: ${inlineUntrusted(record.title)}`,
    ...(record.acceptanceCriteria
      ? [`Acceptance Criteria: ${inlineUntrusted(record.acceptanceCriteria)}`]
      : []),
    ...(record.grantScopes.length > 0
      ? [`Temporary Config Grants (scoped to this delegation): ${record.grantScopes.join(', ')}`]
      : []),
    '',
    fenceQuotedText(record.body),
    '',
    `When done, report upward: \`${BOT_ORCA_CLI} bot report --delegation ${record.delegationId} --summary "<deliverable>" [--result-json '<json>']\``,
    `If blocked, escalate upward: \`${BOT_ORCA_CLI} bot escalate --delegation ${record.delegationId} --reason "<blocker>"\``,
    'Note: Pelago automatically monitors this session — if your turn completes without an explicit report and no child tasks/workers remain active, your final reply is automatically captured and delivered to your superior.'
  ].join('\n')
}

export type PelagoSuperiorWakeKind =
  | 'reported'
  | 'auto_captured'
  | 'failed'
  | 'stalled'
  | 'escalated'
  | 'late_recovery'

export function buildPelagoSuperiorWakePrompt(
  delegation: PelagoDelegationRecord,
  assigneeName: string,
  kind: PelagoSuperiorWakeKind,
  detail: string
): string {
  const who = inlineUntrusted(assigneeName)
  const header =
    kind === 'auto_captured'
      ? `[Pelago Auto-Captured Report · ${delegation.delegationId} · ${who} ended its turn without explicit report]`
      : kind === 'late_recovery'
        ? `[Pelago Late Batch Recovery · ${delegation.batchId ? `Batch ${inlineUntrusted(delegation.batchId)} · ` : ''}${delegation.delegationId} · ${who} recovered with a deliverable]`
        : `[Pelago Delegation ${kind.toUpperCase()} · ${delegation.delegationId} · ${who}]`
  return [
    header,
    `Task: ${inlineUntrusted(delegation.title)}`,
    '',
    fenceQuotedText(detail),
    '',
    `Next actions: \`${BOT_ORCA_CLI} bot delegation accept --id ${delegation.delegationId}\`, \`${BOT_ORCA_CLI} bot delegation reject --id ${delegation.delegationId} --feedback "..."\`, or \`${BOT_ORCA_CLI} bot delegation cancel --id ${delegation.delegationId}\`.`
  ].join('\n')
}

export function buildPelagoBatchCompletePrompt(
  batchId: string,
  siblings: readonly PelagoDelegationRecord[],
  botsById: ReadonlyMap<string, string>
): string {
  const failFastAborted =
    siblings.some((item) => item.notifyPolicy === 'fail_fast_cancel') &&
    siblings.some(
      (item) => item.status === 'failed' || item.status === 'escalated' || item.status === 'stalled'
    )
  const rows = siblings.map((item) => {
    const who = inlineUntrusted(botsById.get(item.assigneeBotId) ?? item.assigneeBotId)
    const tag = item.autoCaptured ? 'auto-captured' : item.status
    const body = inlineUntrusted(
      (item.summary ?? item.lastError ?? item.feedback ?? '(no summary)').slice(0, 600)
    )
    return `- **${item.delegationId}** (${who} · ${tag}): ${inlineUntrusted(item.title)}\n  ${body}`
  })
  const heading = failFastAborted
    ? `[Pelago Batch Fail-Fast Aborted · Batch ${inlineUntrusted(batchId)} · ${siblings.length}/${siblings.length} settled]`
    : `[Pelago Batch Complete · Batch ${inlineUntrusted(batchId)} · ${siblings.length}/${siblings.length} settled]`
  return [
    heading,
    '',
    ...rows,
    '',
    `Review all deliverables above, run \`${BOT_ORCA_CLI} bot delegation accept|reject --id <D-xxx>\`, and synthesize your executive update.`
  ].join('\n')
}

export function buildPelagoEscalationPrompt(
  callerBotName: string,
  severity: 'warn' | 'blocker',
  reason: string,
  delegationId: string | null
): string {
  return [
    `[Pelago Escalation (${severity}) · From: ${inlineUntrusted(callerBotName)}${delegationId ? ` · Delegation ${delegationId}` : ''}]`,
    fenceQuotedText(reason),
    '',
    'Decide whether to resolve, reassign to another subordinate, or escalate further upward.'
  ].join('\n')
}

export function buildPelagoReworkPrompt(
  delegationId: string,
  revision: number,
  maxRevisions: number,
  feedback: string
): string {
  return [
    `[Pelago Rework Request (${revision}/${maxRevisions}) · Delegation ${delegationId}]`,
    fenceQuotedText(feedback)
  ].join('\n')
}
