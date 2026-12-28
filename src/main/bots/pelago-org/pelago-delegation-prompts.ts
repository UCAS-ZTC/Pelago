// Prompt builders for Pelago hierarchical directives, auto-harvested reports, batches, and escalations.
import type { Bot } from '../../../shared/bot-types'
import { PELAGO_OWNER_ORIGIN_LABEL } from '../../../shared/orchestration/workers/dispatched-worker-attention'
import { fenceQuotedText, inlineUntrusted } from '../../../shared/quoted-text-fence'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import { BOT_ORCA_CLI } from '../bot-preamble'
import { formatCodeDeliveryPromptLines } from './pelago-code-delivery-summary'
import {
  DELEGATION_BATCH_INLINE_SUMMARY_CHARS,
  parseDelegationDeliverables
} from './pelago-delegation-deliverables'

function sanitizeInlineCodeRef(text: string, max: number): string {
  return inlineUntrusted(text, max).replaceAll('`', "'")
}

function formatDeliverableRefsLines(resultJson: string | null | undefined, indent = ''): string[] {
  const { artifactIds, deliverablePaths, fullReportPath, codeDeliveries } =
    parseDelegationDeliverables(resultJson)
  const files = [...new Set([...deliverablePaths, ...(fullReportPath ? [fullReportPath] : [])])]
  const lines: string[] = []
  for (const cd of codeDeliveries) {
    lines.push(...formatCodeDeliveryPromptLines(cd, indent))
  }
  if (files.length > 0) {
    lines.push(
      `${indent}Deliverable Files (shared workspace paths — inspect via \`read_file\` if authorized):`,
      fenceQuotedText(files.map((p) => `- ${sanitizeInlineCodeRef(p, 512)}`).join('\n'))
    )
  }
  if (artifactIds.length > 0) {
    lines.push(
      `${indent}Verified Artifacts (inspect via native \`artifact_inspect\` or \`${BOT_ORCA_CLI} bot artifact show <id>\`): ${artifactIds.map((id) => `\`${sanitizeInlineCodeRef(id, 128)}\``).join(', ')}`
    )
  }
  return lines
}

/** Who asked for a turn, in its header: attention alerts the owner only for what no bot asked for. */
export function delegationOriginTag(origin: Bot | null): string {
  const label = origin
    ? `${inlineUntrusted(origin.name)} (${inlineUntrusted(normalizeBotOrg(origin).title ?? normalizeBotOrg(origin).role)})`
    : PELAGO_OWNER_ORIGIN_LABEL
  return `From: ${label}`
}

export function buildPelagoDirectivePrompt(
  record: PelagoDelegationRecord,
  issuer: Bot | null,
  options?: { useNativeCollabTools?: boolean }
): string {
  const reportLines = options?.useNativeCollabTools
    ? [
        `When done, save any deliverable files into your Shared Deliverable Workspace and call the native \`delegation_report\` tool with \`delegation_id: "${record.delegationId}"\`, a concise \`summary\`, and optional \`deliverable_paths\` / \`artifact_ids\` arrays — no shell command needed.`,
        `If blocked, call the native \`delegation_escalate\` tool with \`delegation_id: "${record.delegationId}"\`, \`reason\`, and \`severity: "warn" | "blocker"\`.`
      ]
    : [
        `When done, save any deliverable files into your Shared Deliverable Workspace and report upward as ONE single command (never chain with && or ; and never put double quotes inside single quotes; store detailed/structured outputs in shared deliverable files and attach them via --deliverables): \`${BOT_ORCA_CLI} bot report --delegation ${record.delegationId} --summary "<deliverable>" [--deliverables "<abs-path1,abs-path2>"] [--artifacts "<art_id1,art_id2>"]\``,
        `If blocked, escalate upward: \`${BOT_ORCA_CLI} bot escalate --delegation ${record.delegationId} --reason "<blocker>"\``
      ]
  return [
    `[Pelago Directive · Delegation ${record.delegationId} · ${delegationOriginTag(issuer)}]`,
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
    ...reportLines,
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
  detail: string,
  options?: { useNativeCollabTools?: boolean }
): string {
  const who = inlineUntrusted(assigneeName)
  const header =
    kind === 'auto_captured'
      ? `[Pelago Auto-Captured Report · ${delegation.delegationId} · ${who} ended its turn without explicit report]`
      : kind === 'late_recovery'
        ? `[Pelago Late Batch Recovery · ${delegation.batchId ? `Batch ${inlineUntrusted(delegation.batchId)} · ` : ''}${delegation.delegationId} · ${who} recovered with a deliverable]`
        : `[Pelago Delegation ${kind.toUpperCase()} · ${delegation.delegationId} · ${who}]`
  const deliverableLines = formatDeliverableRefsLines(delegation.resultJson)
  const nextActionsLine = options?.useNativeCollabTools
    ? `Next actions: call native tool \`delegation_action\` with \`delegation_id: "${delegation.delegationId}"\` and \`action: "accept" | "reject" | "cancel"\` (include \`feedback\` when rejecting).`
    : `Next actions: \`${BOT_ORCA_CLI} bot delegation accept --id ${delegation.delegationId}\`, \`${BOT_ORCA_CLI} bot delegation reject --id ${delegation.delegationId} --feedback "..."\`, or \`${BOT_ORCA_CLI} bot delegation cancel --id ${delegation.delegationId}\`.`
  return [
    header,
    `Task: ${inlineUntrusted(delegation.title)}`,
    '',
    fenceQuotedText(detail),
    ...(deliverableLines.length > 0 ? ['', ...deliverableLines] : []),
    '',
    nextActionsLine
  ].join('\n')
}

export function buildPelagoBatchCompletePrompt(
  batchId: string,
  siblings: readonly PelagoDelegationRecord[],
  botsById: ReadonlyMap<string, string>,
  options?: { useNativeCollabTools?: boolean }
): string {
  const failFastAborted =
    siblings.some((item) => item.notifyPolicy === 'fail_fast_cancel') &&
    siblings.some(
      (item) => item.status === 'failed' || item.status === 'escalated' || item.status === 'stalled'
    )
  const rows = siblings.map((item) => {
    const who = inlineUntrusted(botsById.get(item.assigneeBotId) ?? item.assigneeBotId)
    const tag = item.autoCaptured ? 'auto-captured' : item.status
    const rawBody = item.summary ?? item.lastError ?? item.feedback ?? '(no summary)'
    const deliverables = parseDelegationDeliverables(item.resultJson)
    const truncated = rawBody.length > DELEGATION_BATCH_INLINE_SUMMARY_CHARS
    const bodyText = truncated
      ? `${rawBody.slice(0, DELEGATION_BATCH_INLINE_SUMMARY_CHARS)}…${deliverables.fullReportPath ? `\n(truncated — full report saved at ${deliverables.fullReportPath})` : '\n(truncated)'}`
      : rawBody
    const refLines = formatDeliverableRefsLines(item.resultJson, '  ')
    return [
      `- **${item.delegationId}** (${who} · ${tag}): ${inlineUntrusted(item.title)}`,
      fenceQuotedText(bodyText),
      ...refLines
    ].join('\n')
  })
  const heading = failFastAborted
    ? `[Pelago Batch Fail-Fast Aborted · Batch ${inlineUntrusted(batchId)} · ${siblings.length}/${siblings.length} settled]`
    : `[Pelago Batch Complete · Batch ${inlineUntrusted(batchId)} · ${siblings.length}/${siblings.length} settled]`
  const footer = options?.useNativeCollabTools
    ? 'Review all deliverables above, settle each via native tool `delegation_action` (`accept` / `reject`), and synthesize your executive update (you may also publish/update a Home briefing card via `dashboard_card_upsert`).'
    : `Review all deliverables above, run \`${BOT_ORCA_CLI} bot delegation accept|reject --id <D-xxx>\`, and synthesize your executive update.`
  return [heading, '', ...rows, '', footer].join('\n')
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
  feedback: string,
  origin: Bot | null
): string {
  return [
    `[Pelago Rework Request (${revision}/${maxRevisions}) · Delegation ${delegationId} · ${delegationOriginTag(origin)}]`,
    fenceQuotedText(feedback)
  ].join('\n')
}
