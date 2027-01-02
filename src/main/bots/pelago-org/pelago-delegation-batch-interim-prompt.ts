// Prompt builder, admissible operation-id, superior-hierarchy check, and queue withdrawal for `batch_all` interim review.
import { createHash } from 'node:crypto'
import { isOrcaSessionId } from '../../../shared/agent-session/identity/orca-session-address'
import { AGENT_SESSION_MAX_NEW_OPERATION_AGE_MS } from '../../../shared/agent-session/lifecycle/operations/agent-session-host-authority'
import { structuredAgentSessionPayloadFingerprint } from '../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { BOT_QUIET_MARKER } from '../../../shared/bot-quiet-result'
import type { Bot } from '../../../shared/bot-types'
import { fenceQuotedText, inlineUntrusted } from '../../../shared/quoted-text-fence'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { delegationReportCorrection } from '../../../shared/ztc-bots/pelago-delegation-correction'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { ancestorBotsOf } from '../../../shared/ztc-bots/pelago-org-tree'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import { unsettledQueuedMessages } from '../../native-chat/agent-session-wire/delivery/structured-agent-session-queued-stop'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { canonicalOrcaSessionId } from '../../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import { mintAgentSessionOperationId } from '../../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { BOT_ORCA_CLI } from '../bot-preamble'
import { formatCodeDeliveryPromptLines } from './pelago-code-delivery-summary'
import { reviewWaysWords } from './pelago-delegation-review-words'
import { correctedRowLines } from './pelago-delegation-correction-prompts'
import {
  DELEGATION_BATCH_INLINE_SUMMARY_CHARS,
  parseDelegationDeliverables
} from './pelago-delegation-deliverables'
import { ACTIVE_DELEGATION_STATUS_SET } from './pelago-delegation-wake'
import { formatDeliverableChecksPromptLines } from './pelago-deliverable-checks-prompt'
import type { CurrentFileHashResult } from './pelago-deliverable-file-facts'

function hex16(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16)
}

export function batchInterimScopeKey(scope: {
  batchId: string
  issuerBotId: string | null
  parentDelegationId: string | null
}): string {
  return `batch:${scope.issuerBotId ?? 'owner'}:${scope.parentDelegationId ?? 'root'}:${scope.batchId}`
}

/** True when the woken superior itself reports to an active superior bot (so its turn end is not owner-facing news). */
export function targetReportsToSuperiorBot(
  bots: readonly Bot[],
  targetBot: Bot,
  departments?: readonly PelagoDepartmentRecord[],
  parentDelegation?: Pick<PelagoDelegationRecord, 'issuerBotId'> | null
): boolean {
  if (parentDelegation?.issuerBotId && parentDelegation.issuerBotId !== targetBot.id) {
    const parentIssuer = bots.find((entry) => entry.id === parentDelegation.issuerBotId)
    if (parentIssuer && !parentIssuer.paused) {
      return true
    }
  }
  return ancestorBotsOf(bots, targetBot.id, departments).some(
    (ancestor) => ancestor.id !== targetBot.id && !ancestor.paused
  )
}

/** Resolves whether `targetBot` itself reports to an active superior bot (including via `parentDelegationId`). */
export async function resolveHasSuperiorForDelegation(
  deps: Pick<PelagoSupervisorDeps, 'store'>,
  bots: readonly Bot[],
  targetBot: Bot,
  departments: readonly PelagoDepartmentRecord[] | undefined,
  parentDelegationId: string | null | undefined
): Promise<boolean> {
  const parentDel = parentDelegationId
    ? await Promise.resolve(deps.store().getDelegation(parentDelegationId)).catch(() => null)
    : null
  return targetReportsToSuperiorBot(bots, targetBot, departments, parentDel)
}

/** Deterministic, host-admissible operation id for one batch interim review wake. */
export function buildBatchInterimWakeMessageId(
  scope: { batchId: string; issuerBotId: string | null; parentDelegationId: string | null },
  items: readonly Pick<
    PelagoDelegationRecord,
    'delegationId' | 'revisionCount' | 'settledAt' | 'updatedAt'
  >[],
  now: number
): string {
  const latestChanged = items.reduce(
    (max, item) => Math.max(max, item.settledAt ?? item.updatedAt),
    0
  )
  const admissible =
    latestChanged > 0 &&
    latestChanged <= now &&
    now - latestChanged < AGENT_SESSION_MAX_NEW_OPERATION_AGE_MS / 2
  const stamp = String(admissible ? latestChanged : now).padStart(13, '0')
  const itemsSig = items
    .map((item) => `${item.delegationId}:r${item.revisionCount}`)
    .toSorted()
    .join(',')
  return `${stamp}-${hex16(batchInterimScopeKey(scope))}${hex16(`${itemsSig}:interim`)}`
}

function sanitizeInlineCodeRef(text: string, max: number): string {
  return inlineUntrusted(text, max).replaceAll('`', "'")
}

function formatItemDeliverableLines(resultJson: string | null | undefined): string[] {
  const { artifactIds, deliverablePaths, fullReportPath, codeDeliveries } =
    parseDelegationDeliverables(resultJson)
  const files = [...new Set([...deliverablePaths, ...(fullReportPath ? [fullReportPath] : [])])]
  const lines: string[] = []
  for (const cd of codeDeliveries) {
    lines.push(...formatCodeDeliveryPromptLines(cd, '  '))
  }
  if (files.length > 0) {
    lines.push(
      '  Deliverable Files (shared workspace paths — inspect via `read_file` if authorized):',
      fenceQuotedText(files.map((p) => `- ${sanitizeInlineCodeRef(p, 512)}`).join('\n'))
    )
  }
  if (artifactIds.length > 0) {
    lines.push(
      `  Verified Artifacts (inspect via native \`artifact_inspect\` or \`${BOT_ORCA_CLI} bot artifact show <id>\`): ${artifactIds.map((id) => `\`${sanitizeInlineCodeRef(id, 128)}\``).join(', ')}`
    )
  }
  return lines
}

/** Builds an interim review wake for one or more newly arrived `batch_all` items while siblings are still running. */
export function buildPelagoBatchInterimReviewPrompt(args: {
  batchId: string
  pendingItems: readonly PelagoDelegationRecord[]
  allSiblings: readonly PelagoDelegationRecord[]
  expectedCount?: number | null
  botsById: ReadonlyMap<string, string>
  useNativeCollabTools?: boolean
  hasSuperior?: boolean
  correctedIds?: ReadonlySet<string>
  liveHashesByDelegationId?: ReadonlyMap<string, ReadonlyMap<string, CurrentFileHashResult>>
}): string {
  const { batchId, pendingItems, allSiblings, botsById, useNativeCollabTools, hasSuperior } = args
  const totalCount = Math.max(allSiblings.length, args.expectedCount ?? 0)
  const activeSiblings = allSiblings.filter((item) => ACTIVE_DELEGATION_STATUS_SET.has(item.status))
  const undispatchedCount = Math.max(0, totalCount - allSiblings.length)
  const settledCount = allSiblings.length - activeSiblings.length
  const idList = pendingItems.map((item) => item.delegationId).join(', ')
  const whoList = [
    ...new Set(
      pendingItems.map((item) =>
        inlineUntrusted(botsById.get(item.assigneeBotId) ?? item.assigneeBotId)
      )
    )
  ].join(', ')
  const stillWorkingParts = activeSiblings.map(
    (item) =>
      `${inlineUntrusted(botsById.get(item.assigneeBotId) ?? item.assigneeBotId)} (${inlineUntrusted(item.title)})`
  )
  if (undispatchedCount > 0) {
    stillWorkingParts.push(`${undispatchedCount} more task(s) pending`)
  }
  const stillWorking = stillWorkingParts.length > 0 ? stillWorkingParts.join(', ') : 'remaining tasks'
  const progressSuffix =
    pendingItems.length > 1 ? ` (${pendingItems.length} newly ready for review)` : ''
  const rows = pendingItems.map((item) => {
    const who = inlineUntrusted(botsById.get(item.assigneeBotId) ?? item.assigneeBotId)
    const tag = item.autoCaptured ? 'auto-captured' : item.status
    const rawBody = item.summary ?? item.lastError ?? item.feedback ?? '(no summary)'
    const deliverables = parseDelegationDeliverables(item.resultJson)
    const truncated = rawBody.length > DELEGATION_BATCH_INLINE_SUMMARY_CHARS
    const bodyText = truncated
      ? `${rawBody.slice(0, DELEGATION_BATCH_INLINE_SUMMARY_CHARS)}\u2026${deliverables.fullReportPath ? `\n(truncated — full report saved at ${deliverables.fullReportPath})` : '\n(truncated)'}`
      : rawBody
    const refLines = formatItemDeliverableLines(item.resultJson)
    const correctedLine = args.correctedIds?.has(item.delegationId) && delegationReportCorrection(item)?.replacedHostNote !== false
      ? ['  Note: Formal report replacing the earlier auto-captured summary.']
      : []
    return [
      `- **${item.delegationId}** (${who} \u00b7 ${tag}): ${inlineUntrusted(item.title)}`,
      fenceQuotedText(bodyText),
      ...correctedLine,
      ...correctedRowLines(item, Boolean(useNativeCollabTools)),
      ...refLines,
      ...formatDeliverableChecksPromptLines({
        delegation: item,
        indent: '  ',
        liveHashes: args.liveHashesByDelegationId?.get(item.delegationId)
      })
    ].join('\n')
  })
  const settleAction = useNativeCollabTools
    ? pendingItems.length === 1
      ? `call native tool \`delegation_action\` with \`delegation_id: "${pendingItems[0]!.delegationId}"\` and \`action: "accept" | "reject"\` (optional \`note\` when accepting; \`feedback\` when rejecting)`
      : 'settle each item above via native tool `delegation_action` (`delegation_id`, `action: "accept" | "reject"`, optional `note` when accepting; `feedback` when rejecting)'
    : pendingItems.length === 1
      ? `run \`${BOT_ORCA_CLI} bot delegation accept --id ${pendingItems[0]!.delegationId} [--note "<what you checked>"]\` or \`${BOT_ORCA_CLI} bot delegation reject --id ${pendingItems[0]!.delegationId} --feedback "..."\``
      : `settle each item above via \`${BOT_ORCA_CLI} bot delegation accept --id <D-xxx> [--note "<what you checked>"]\` or \`${BOT_ORCA_CLI} bot delegation reject --id <D-xxx> --feedback "..."\``
  const holdRule = hasSuperior
    ? 'The batch is NOT complete yet — do NOT report the parent task upward yet; wait for Batch Complete.'
    : 'The batch is NOT complete yet — do NOT deliver a final answer to the owner yet; wait for Batch Complete.'
  const quietTail = hasSuperior
    ? `after settling, end your turn with only \`${BOT_QUIET_MARKER}\`.`
    : `after settling, end your turn with only \`${BOT_QUIET_MARKER}\` unless you need input from the owner.`
  return [
    `[Pelago Batch Interim Review \u00b7 Batch ${inlineUntrusted(batchId)} \u00b7 ${settledCount}/${totalCount} \u00b7 ${idList} \u00b7 ${whoList}]`,
    `Progress: ${settledCount} of ${totalCount} tasks in batch "${inlineUntrusted(batchId)}" have arrived${progressSuffix}. Still in progress: ${stillWorking}.`,
    `Review ${pendingItems.length === 1 ? 'this deliverable' : 'these deliverables'} now (accept or reject for rework). ${holdRule}`,
    '',
    ...rows,
    '',
    `Next actions: ${settleAction}; ${quietTail} ${reviewWaysWords(Boolean(useNativeCollabTools))}`
  ].join('\n')
}

/** Withdraws still-queued interim batch review wakes for `batchId` before delivering `Batch Complete`. */
export async function withdrawQueuedBatchInterimWakesForBot(
  bot: Pick<Bot, 'chatSessionId'>,
  sessionId: string | null,
  batchId: string
): Promise<number> {
  const host = getStructuredAgentSessionHost()
  if (!host) {
    return 0
  }
  const prefix = `[Pelago Batch Interim Review \u00b7 Batch ${inlineUntrusted(batchId)} \u00b7`
  const candidateIds = new Set<string>()
  for (const raw of [sessionId, bot.chatSessionId ?? null]) {
    if (!raw?.trim()) {
      continue
    }
    candidateIds.add(raw)
    if (isOrcaSessionId(raw)) {
      const canonical = canonicalOrcaSessionId(raw)
      if (canonical) {
        candidateIds.add(canonical)
      }
    }
  }
  let removed = 0
  for (const sid of candidateIds) {
    if (!host.hasSession(sid) || !host.deps.store.getConversation(sid)) {
      continue
    }
    let matchingIds: string[] = []
    try {
      const { journal } = await host.conversation(sid)
      const queued = await unsettledQueuedMessages(journal)
      matchingIds = queued
        .filter((row) => {
          const blocks = row.body?.blocks
          if (!Array.isArray(blocks)) {
            return false
          }
          const text = blocks
            .map((b) =>
              b && typeof b === 'object' && 'text' in b && typeof b.text === 'string' ? b.text : ''
            )
            .join('\n')
          return text.startsWith(prefix)
        })
        .map((row) => row.messageId)
    } catch {
      continue
    }
    for (const messageId of matchingIds) {
      const latestConv = host.deps.store.getConversation(sid)
      if (!latestConv) {
        break
      }
      const res = await host
        .queuedMessageDelete(
          { callerKey: 'pelago-delegation:batch-interim-withdraw' },
          {
            envelope: {
              sessionId: sid,
              clientOperationId: mintAgentSessionOperationId(Date.now()),
              expectedRuntimeFence: latestConv.currentFence,
              payloadFingerprint: structuredAgentSessionPayloadFingerprint({
                method: 'agentSession.queuedMessageDelete',
                sessionId: sid,
                fields: { messageId }
              })
            },
            messageId
          }
        )
        .catch(() => null)
      if (res?.ok && res.value.deleted) {
        removed += 1
      }
    }
  }
  return removed
}
