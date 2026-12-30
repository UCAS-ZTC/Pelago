// Prompt builders for Pelago hierarchical directives, auto-harvested reports, batches, and escalations.
import type { Bot } from '../../../shared/bot-types'
import { PELAGO_OWNER_ORIGIN_LABEL } from '../../../shared/orchestration/workers/dispatched-worker-attention'
import { fenceQuotedText, inlineUntrusted } from '../../../shared/quoted-text-fence'
import type {
  PelagoDelegationRecord,
  PelagoDelegationSharedFile
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import { BOT_ORCA_CLI } from '../bot-preamble'
import { formatCodeDeliveryPromptLines } from './pelago-code-delivery-summary'
import {
  DELEGATION_BATCH_INLINE_SUMMARY_CHARS,
  parseDelegationDeliverables
} from './pelago-delegation-deliverables'
import { formatDeliverableChecksPromptLines } from './pelago-deliverable-checks-prompt'
import type { CurrentFileHashResult } from './pelago-deliverable-file-facts'
import { formatSharedReferenceFilesPromptLines } from './pelago-delegation-shared-files-cleanup'

function sanitizeInlineCodeRef(text: string, max: number): string {
  return inlineUntrusted(text, max).replaceAll('`', "'")
}

function formatDeliverableRefsLines(
  delegation: Pick<PelagoDelegationRecord, 'delegationId' | 'resultJson' | 'acceptanceCriteria'>,
  indent = '',
  liveHashes?: ReadonlyMap<string, CurrentFileHashResult>
): string[] {
  const { artifactIds, deliverablePaths, fullReportPath, codeDeliveries } =
    parseDelegationDeliverables(delegation.resultJson)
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
  lines.push(...formatDeliverableChecksPromptLines({ delegation, indent, liveHashes }))
  return lines
}

/** Who asked for a turn, in its header: attention alerts the owner only for what no bot asked for. */
export function delegationOriginTag(origin: Bot | null): string {
  const label = origin
    ? `${inlineUntrusted(origin.name)} (${inlineUntrusted(normalizeBotOrg(origin).title ?? normalizeBotOrg(origin).role)})`
    : PELAGO_OWNER_ORIGIN_LABEL
  return `From: ${label}`
}

/** The issuer's word on the work, for the helpers of the one who takes it on. */
function subAgentHintLines(record: PelagoDelegationRecord): string[] {
  const { requestedTier, requestedSpecialty } = record.routing ?? {}
  if (!requestedTier && !requestedSpecialty) {
    return []
  }
  const flags = [
    ...(requestedTier ? [`--tier ${requestedTier}`] : []),
    ...(requestedSpecialty ? [`--specialty ${requestedSpecialty}`] : [])
  ].join(' ')
  return [
    `Suggested Sub-agents: ${flags} (you do this task on your own model; for parts you hand out: \`${BOT_ORCA_CLI} bot model run ${flags} --prompt "..."\`)`
  ]
}

/** What an employee reads when a task that failed or stalled comes to it once more. */
export function buildPelagoRetryNote(what: string): string {
  return [
    '[Pelago: second and last try of this task]',
    what,
    `Find out what went wrong before you repeat it. A part that needs a stronger model can go to a sub-agent: \`${BOT_ORCA_CLI} bot model run --tier frontier --prompt "..."\`. Then report as usual.`
  ].join('\n')
}

export function buildPelagoDirectivePrompt(
  record: PelagoDelegationRecord,
  issuer: Bot | null,
  options?: { useNativeCollabTools?: boolean }
): string {
  const reportLines = options?.useNativeCollabTools
    ? [
        `When done, save any deliverable files into your Shared Deliverable Workspace and call the native \`delegation_report\` tool with \`delegation_id: "${record.delegationId}"\`, a concise \`summary\`, and optional \`deliverable_paths\` / \`checks\` / \`artifact_ids\` arrays — no shell command needed.`,
        `If blocked, call the native \`delegation_escalate\` tool with \`delegation_id: "${record.delegationId}"\`, \`reason\`, and \`severity: "warn" | "blocker"\`.`
      ]
    : [
        `When done, save any deliverable files into your Shared Deliverable Workspace and report upward as ONE single command (never chain with && or ; and never put double quotes inside single quotes; store detailed/structured outputs in shared deliverable files and attach them via --deliverables): \`${BOT_ORCA_CLI} bot report --delegation ${record.delegationId} (--summary "<deliverable>" | --summary-file <path>) [--deliverables "<abs-path1,abs-path2>"] [--checks "a; b" | --checks-file <path>] [--artifacts "<art_id1,art_id2>"]\``,
        `If blocked, escalate upward: \`${BOT_ORCA_CLI} bot escalate --delegation ${record.delegationId} --reason "<blocker>"\``
      ]
  const sharedFileLines = formatSharedReferenceFilesPromptLines(record.sharedFiles, issuer)
  return [
    `[Pelago Directive · Delegation ${record.delegationId} · ${delegationOriginTag(issuer)}]`,
    `Title: ${inlineUntrusted(record.title)}`,
    ...(record.acceptanceCriteria
      ? [`Acceptance Criteria: ${inlineUntrusted(record.acceptanceCriteria)}`]
      : []),
    ...(record.grantScopes.length > 0
      ? [`Temporary Config Grants (scoped to this delegation): ${record.grantScopes.join(', ')}`]
      : []),
    ...subAgentHintLines(record),
    '',
    fenceQuotedText(record.body),
    ...(sharedFileLines.length > 0 ? ['', ...sharedFileLines] : []),
    '',
    ...reportLines,
    'Note: Pelago automatically monitors this session — if your turn completes without an explicit report and no child tasks/workers remain active, your final reply is automatically captured and delivered to your superior.'
  ].join('\n')
}

export type PelagoSuperiorWakeKind =
  | 'reported'
  | 'corrected_report'
  | 'auto_captured'
  | 'failed'
  | 'stalled'
  | 'escalated'
  | 'late_recovery'
  | 'review_reminder'
  | 'review_escalated'

export function buildPelagoSuperiorWakePrompt(
  delegation: PelagoDelegationRecord,
  assigneeName: string,
  kind: PelagoSuperiorWakeKind,
  detail: string,
  options?: {
    useNativeCollabTools?: boolean
    hasSuperior?: boolean
    liveHashes?: ReadonlyMap<string, CurrentFileHashResult>
  }
): string {
  const who = inlineUntrusted(assigneeName)
  const internalTag = options?.hasSuperior ? ' \u00b7 Internal' : ''
  const header =
    kind === 'auto_captured'
      ? `[Pelago Auto-Captured Report${internalTag} · ${delegation.delegationId} · ${who} ended its turn without explicit report]`
      : kind === 'corrected_report'
        ? `[Pelago Corrected Report${internalTag} · ${delegation.delegationId} · ${who}]`
        : kind === 'late_recovery'
        ? `[Pelago Late Batch Recovery${internalTag} · ${delegation.batchId ? `Batch ${inlineUntrusted(delegation.batchId)} · ` : ''}${delegation.delegationId} · ${who} recovered with a deliverable]`
        : kind === 'review_reminder'
          ? `[Pelago Review Reminder${internalTag} · ${delegation.delegationId} · ${who}]`
          : kind === 'review_escalated'
            ? `[Pelago Review Escalation${internalTag} · ${delegation.delegationId} · ${who}]`
            : `[Pelago Delegation ${kind.toUpperCase()}${internalTag} · ${delegation.delegationId} · ${who}]`
  const deliverableLines = formatDeliverableRefsLines(delegation, '', options?.liveHashes)
  const nextActionsLine = options?.useNativeCollabTools
    ? `Next actions: call native tool \`delegation_action\` with \`delegation_id: "${delegation.delegationId}"\` and \`action: "accept" | "reject" | "cancel"\` (optional \`note\` when accepting; \`feedback\` when rejecting).`
    : `Next actions: \`${BOT_ORCA_CLI} bot delegation accept --id ${delegation.delegationId} [--note "<what you checked>"]\`, \`${BOT_ORCA_CLI} bot delegation reject --id ${delegation.delegationId} --feedback "..."\`, or \`${BOT_ORCA_CLI} bot delegation cancel --id ${delegation.delegationId}\`.`
  return [
    header,
    `Task: ${inlineUntrusted(delegation.title)}`,
    ...(kind === 'corrected_report'
      ? ['Note: This is a corrected formal report replacing the earlier auto-captured summary.']
      : []),
    '',
    fenceQuotedText(detail),
    ...(deliverableLines.length > 0 ? ['', ...deliverableLines] : []),
    '',
    nextActionsLine
  ].join('\n')
}

function buildBatchCompleteFooter(
  batchId: string,
  siblings: readonly PelagoDelegationRecord[],
  useNativeCollabTools: boolean
): string {
  const safeBatchId = sanitizeInlineCodeRef(batchId, 64)
  const awaitingReview = siblings.filter((item) => item.status === 'submitted')
  const alreadyAccepted = siblings.filter((item) => item.status === 'accepted')
  const stopped = siblings.filter(
    (item) =>
      item.status === 'failed' ||
      item.status === 'escalated' ||
      item.status === 'stalled' ||
      item.status === 'canceled'
  )
  const parts: string[] = []
  if (alreadyAccepted.length > 0) {
    parts.push(
      `Already reviewed and accepted (no need to review again): ${alreadyAccepted.map((item) => item.delegationId).join(', ')}.`
    )
  }
  if (awaitingReview.length >= 2) {
    parts.push(
      useNativeCollabTools
        ? `Review the ${awaitingReview.length} reported deliverables above and settle them via native tool \`delegation_action\` (\`accept\` / \`reject\`, or accept all reported items you issued in this batch at once with \`action: "accept"\`, \`batch_id: "${safeBatchId}"\`).`
        : `Review the ${awaitingReview.length} reported deliverables above and run \`${BOT_ORCA_CLI} bot delegation accept --batch ${safeBatchId}\` to accept all reported items you issued at once (or \`${BOT_ORCA_CLI} bot delegation accept|reject --id <D-xxx>\` individually).`
    )
  } else if (awaitingReview.length === 1) {
    const id = awaitingReview[0]!.delegationId
    parts.push(
      useNativeCollabTools
        ? `Review the reported deliverable above (${id}) and settle it via native tool \`delegation_action\` (\`delegation_id: "${id}"\`, \`action: "accept" | "reject"\`).`
        : `Review the reported deliverable above (${id}) and run \`${BOT_ORCA_CLI} bot delegation accept --id ${id}\` or \`${BOT_ORCA_CLI} bot delegation reject --id ${id} --feedback "..."\`.`
    )
  }
  if (stopped.length > 0) {
    const stoppedList = stopped.map((item) => `${item.delegationId} (${item.status})`).join(', ')
    const redispatchCmd = useNativeCollabTools
      ? '`delegation_dispatch`'
      : `\`${BOT_ORCA_CLI} bot dispatch\``
    parts.push(
      `Stopped: ${stoppedList} — these tasks have already stopped. To continue them, dispatch a new task via ${redispatchCmd} or assign another employee.`
    )
  }
  if (parts.length === 0) {
    parts.push('All tasks in this batch are already settled.')
  }
  if (awaitingReview.length > 0 || stopped.length === 0) {
    parts.push(
      useNativeCollabTools
        ? 'Then synthesize your executive update (you may also publish/update a Home briefing card via `dashboard_card_upsert`).'
        : `Then synthesize your executive update (you may also publish/update a Home briefing card via \`${BOT_ORCA_CLI} bot card upsert\`).`
    )
  }
  return parts.join(' ')
}

export function buildPelagoBatchCompletePrompt(
  batchId: string,
  siblings: readonly PelagoDelegationRecord[],
  botsById: ReadonlyMap<string, string>,
  options?: {
    useNativeCollabTools?: boolean
    hasSuperior?: boolean
    liveHashesByDelegationId?: ReadonlyMap<string, ReadonlyMap<string, CurrentFileHashResult>>
  }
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
    const refLines = formatDeliverableRefsLines(
      item,
      '  ',
      options?.liveHashesByDelegationId?.get(item.delegationId)
    )
    return [
      `- **${item.delegationId}** (${who} · ${tag}): ${inlineUntrusted(item.title)}`,
      fenceQuotedText(bodyText),
      ...refLines,
      ...(item.status === 'accepted'
        ? ['  Status: Already reviewed and accepted — no need to review again.']
        : [])
    ].join('\n')
  })
  const internalTag = options?.hasSuperior ? ' \u00b7 Internal' : ''
  const heading = failFastAborted
    ? `[Pelago Batch Fail-Fast Aborted${internalTag} · Batch ${inlineUntrusted(batchId)} · ${siblings.length}/${siblings.length} settled]`
    : `[Pelago Batch Complete${internalTag} · Batch ${inlineUntrusted(batchId)} · ${siblings.length}/${siblings.length} settled]`
  const footer = buildBatchCompleteFooter(batchId, siblings, Boolean(options?.useNativeCollabTools))
  return [heading, '', ...rows, '', footer].join('\n')
}

export function buildPelagoEscalationPrompt(
  callerBotName: string,
  severity: 'warn' | 'blocker',
  reason: string,
  delegationId: string | null,
  options?: { hasSuperior?: boolean }
): string {
  const internalTag = options?.hasSuperior ? ' \u00b7 Internal' : ''
  return [
    `[Pelago Escalation (${severity})${internalTag} · From: ${inlineUntrusted(callerBotName)}${delegationId ? ` · Delegation ${delegationId}` : ''}]`,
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
  origin: Bot | null,
  sharedFiles?: readonly PelagoDelegationSharedFile[]
): string {
  const sharedLines = formatSharedReferenceFilesPromptLines(sharedFiles, origin)
  return [
    `[Pelago Rework Request (${revision}/${maxRevisions}) · Delegation ${delegationId} · ${delegationOriginTag(origin)}]`,
    fenceQuotedText(feedback),
    ...(sharedLines.length > 0 ? ['', ...sharedLines] : [])
  ].join('\n')
}
