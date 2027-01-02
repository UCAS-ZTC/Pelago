// Batch Complete / Fail-Fast Aborted prompt builder for Pelago delegations.
import { fenceQuotedText, inlineUntrusted } from '../../../shared/quoted-text-fence'
import { openPartsOf } from '../../../shared/ztc-bots/pelago-matter-stop-contract'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { JUDGE_RESULT_WORDS } from '../../../shared/ztc-bots/pelago-handed-out-words'
import { BOT_ORCA_CLI } from '../bot-preamble'
import { openPartsLine } from './pelago-matter-open-parts'
import { formatCodeDeliveryPromptLines } from './pelago-code-delivery-summary'
import { correctedRowLines } from './pelago-delegation-correction-prompts'
import {
  DELEGATION_BATCH_INLINE_SUMMARY_CHARS,
  parseDelegationDeliverables
} from './pelago-delegation-deliverables'
import { formatDeliverableChecksPromptLines } from './pelago-deliverable-checks-prompt'
import type { CurrentFileHashResult } from './pelago-deliverable-file-facts'

function sanitizeInlineCodeRef(text: string, max: number): string {
  return inlineUntrusted(text, max).replaceAll('`', "'")
}

export function formatDelegationDeliverableRefLines(
  delegation: Pick<PelagoDelegationRecord, 'delegationId' | 'resultJson' | 'acceptanceCriteria'>,
  indent = '',
  liveHashes?: ReadonlyMap<string, CurrentFileHashResult>,
  includeChecks = true
): string[] {
  const { artifactIds, deliverablePaths, fullReportPath, codeDeliveries } =
    parseDelegationDeliverables(delegation.resultJson)
  const files = [...new Set([...deliverablePaths, ...(fullReportPath ? [fullReportPath] : [])])]
  const openParts = openPartsOf(delegation.resultJson)
  const lines: string[] = openParts.length > 0 ? [`${indent}Note: ${openPartsLine(openParts)}.`] : []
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
  if (includeChecks) {
    lines.push(...formatDeliverableChecksPromptLines({ delegation, indent, liveHashes }))
  }
  return lines
}

function buildBatchCompleteFooter(
  batchId: string,
  siblings: readonly PelagoDelegationRecord[],
  useNativeCollabTools: boolean,
  hasSuperior: boolean,
  missingExpectedCount = 0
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
  if (missingExpectedCount > 0) {
    parts.push(
      `Note: ${missingExpectedCount} expected task(s) in this batch were never dispatched before timeout.`
    )
  }
  if (alreadyAccepted.length > 0) {
    parts.push(
      `Already accepted: ${alreadyAccepted.map((item) => item.delegationId).join(', ')}.`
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
  if (awaitingReview.length > 0) {
    parts.push(JUDGE_RESULT_WORDS)
  }
  if (stopped.length > 0) {
    const stoppedList = stopped.map((item) => `${item.delegationId} (${item.status})`).join(', ')
    const redispatchCmd = useNativeCollabTools
      ? '`delegation_dispatch`'
      : `\`${BOT_ORCA_CLI} bot dispatch\``
    parts.push(
      `Stopped: ${stoppedList}. To continue them, dispatch a new task via ${redispatchCmd} or assign another employee.`
    )
  }
  if (parts.length === 0) {
    parts.push('All tasks in this batch are already settled.')
  }
  if (awaitingReview.length > 0 || stopped.length === 0) {
    parts.push(
      hasSuperior
        ? useNativeCollabTools
          ? 'Then report your combined result upward via `delegation_report`.'
          : `Then report your combined result upward via \`${BOT_ORCA_CLI} bot report\`.`
        : useNativeCollabTools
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
    missingExpectedCount?: number
    /** The owner's words the results are judged by (`askedForLines`). */
    askedFor?: readonly string[]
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
    if (item.status === 'accepted') {
      const refLines = formatDelegationDeliverableRefLines(item, '  ', undefined, false)
      return [
        `- **${item.delegationId}** (${who} · accepted): ${inlineUntrusted(item.title)}`,
        '  Status: Already reviewed and accepted — no need to review again.',
        ...refLines
      ].join('\n')
    }
    const tag = item.autoCaptured ? 'auto-captured' : item.status
    const rawBody = item.summary ?? item.lastError ?? item.feedback ?? '(no summary)'
    const deliverables = parseDelegationDeliverables(item.resultJson)
    const truncated = rawBody.length > DELEGATION_BATCH_INLINE_SUMMARY_CHARS
    const bodyText = truncated
      ? `${rawBody.slice(0, DELEGATION_BATCH_INLINE_SUMMARY_CHARS)}…${deliverables.fullReportPath ? `\n(truncated — full report saved at ${deliverables.fullReportPath})` : '\n(truncated)'}`
      : rawBody
    const refLines = formatDelegationDeliverableRefLines(
      item,
      '  ',
      options?.liveHashesByDelegationId?.get(item.delegationId)
    )
    return [
      `- **${item.delegationId}** (${who} · ${tag}): ${inlineUntrusted(item.title)}`,
      fenceQuotedText(bodyText),
      ...(item.status === 'submitted' ? correctedRowLines(item, Boolean(options?.useNativeCollabTools)) : []),
      ...refLines
    ].join('\n')
  })
  const internalTag = options?.hasSuperior ? ' \u00b7 Internal' : ''
  const heading = failFastAborted
    ? `[Pelago Batch Fail-Fast Aborted${internalTag} · Batch ${inlineUntrusted(batchId)} · ${siblings.length}/${siblings.length} settled]`
    : `[Pelago Batch Complete${internalTag} · Batch ${inlineUntrusted(batchId)} · ${siblings.length}/${siblings.length} settled]`
  const footer = buildBatchCompleteFooter(
    batchId,
    siblings,
    Boolean(options?.useNativeCollabTools),
    Boolean(options?.hasSuperior),
    options?.missingExpectedCount ?? 0
  )
  return [heading, '', ...rows, ...(options?.askedFor ?? []), '', footer].join('\n')
}
