// Shared promotion of superior->subordinate handoff messages into tracked Pelago delegations or rework.
import { isOrcaSessionId } from '../../../shared/agent-session/identity/orca-session-address'
import type { Bot } from '../../../shared/bot-types'
import { countedRevisions } from '../../../shared/ztc-bots/pelago-delegation-send-back'
import { HANDED_OUT_WORDS } from '../../../shared/ztc-bots/pelago-handed-out-words'
import { hasAnyOrgHierarchy, listSubtreeBotIds } from '../../../shared/ztc-bots/pelago-org-tree'
import { collectActiveModelFabricVaultSecrets } from '../../pelago-direct/pelago-direct-model-catalog'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { canonicalOrcaSessionId } from '../../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import {
  buildHandoffDelegationReceipt,
  buildHandoffReworkFeedback,
  deriveHandoffDelegationTitle,
  findReportableDelegationBySession,
  formatAmbiguousBotTargetError,
  formatPeerHandoffNonSubordinateNote,
  normalizeBotTargetSelector,
  resolveUniqueBotTarget,
  type HandoffDelegationReceipt,
  type SubordinateHandoffOutcome,
  type UniqueBotTargetResolution
} from './pelago-handoff-delegation-helpers'
import { stillOpen } from './pelago-delegation-order'
import { formatSkippedSharedFilesNote } from './pelago-handed-file-carry'
import type { PelagoOrgRemote } from './pelago-org-ops'

export {
  buildHandoffDelegationReceipt,
  buildHandoffReworkFeedback,
  deriveHandoffDelegationTitle,
  findReportableDelegationBySession,
  formatAmbiguousBotTargetError,
  formatPeerHandoffNonSubordinateNote,
  normalizeBotTargetSelector,
  resolveUniqueBotTarget,
  type HandoffDelegationReceipt,
  type SubordinateHandoffOutcome,
  type UniqueBotTargetResolution
}

const MAX_DELEGATION_BODY_CHARS = 32_000

const sameChat = (a: string | null, b: string | null): boolean => {
  const main = (id: string): string => (isOrcaSessionId(id) ? canonicalOrcaSessionId(id) : id)
  return a !== null && b !== null && main(a) === main(b)
}

export type HandoffEvaluationResult =
  | { kind: 'promoted'; outcome: SubordinateHandoffOutcome }
  | { kind: 'peer_mail'; peerNote: string | null }

async function resolveActiveParentDelegationId(
  store: Pick<PelagoOrgRemote, 'findActiveDelegationBySession'>,
  senderBotId: string,
  senderSessionId: string | null
): Promise<string | null> {
  if (!senderSessionId?.trim()) {
    return null
  }
  const direct = await store.findActiveDelegationBySession(senderSessionId)
  if (direct && direct.assigneeBotId === senderBotId) {
    return direct.delegationId
  }
  if (isOrcaSessionId(senderSessionId)) {
    const canonical = canonicalOrcaSessionId(senderSessionId)
    if (canonical && canonical !== senderSessionId) {
      const byCanonical = await store.findActiveDelegationBySession(canonical)
      if (byCanonical && byCanonical.assigneeBotId === senderBotId) {
        return byCanonical.delegationId
      }
    }
  }
  return null
}

/**
 * Single decision point shared by `teammate_send` and `orchestration.send --to bot:X --type handoff`:
 * - Subordinate target (direct or skip-level via `listSubtreeBotIds`) on an owner-acting turn:
 *   - 1 matching unreviewed `submitted` delegation (same issuer, target, parent) -> reject with feedback for rework.
 *   - 2+ matching `submitted` delegations -> do not guess; return candidate list asking for `delegation_action`.
 *   - work this chat gave them still under way -> do not guess whether it is about that; ask the sender. Taken for a new
 *     task, "60 people now, not 40" had one employee change the same file from two chats at once.
 *   - none of these -> dispatch formal tracked delegation (`notifyPolicy: 'each'`).
 * - Peer, cross-department, reverse (subordinate -> superior), or non-owner turn:
 *   - Stays ordinary peer mail, with a note when target is not a subordinate in an active org hierarchy.
 */
export async function evaluateTeammateHandoff(input: {
  runtime: OrcaRuntimeService
  senderBot: Bot
  senderSessionId: string | null
  senderActsForOwner: boolean
  targetBot: Bot
  subject?: string
  body?: string
  useNativeCollabTools: boolean
}): Promise<HandoffEvaluationResult> {
  const { runtime, senderBot, senderSessionId, senderActsForOwner, targetBot } = input
  const bots = runtime.bots.list()
  const departments = (await runtime.pelagoOrg?.listDepartments?.().catch(() => [])) ?? []
  if (!hasAnyOrgHierarchy(bots, departments)) {
    return { kind: 'peer_mail', peerNote: null }
  }
  const subtreeIds = listSubtreeBotIds(bots, senderBot.id, departments)
  if (!subtreeIds.includes(targetBot.id)) {
    return {
      kind: 'peer_mail',
      peerNote:
        targetBot.id === senderBot.id ? null : formatPeerHandoffNonSubordinateNote(targetBot.name)
    }
  }
  if (senderBot.paused) {
    throw new Error(`Paused bot "${senderBot.name}" cannot dispatch tasks.`)
  }
  if (targetBot.paused) {
    throw new Error(`Cannot dispatch to paused bot "${targetBot.name}". Unpause it first.`)
  }
  if (!senderActsForOwner) {
    // External non-owner turns must never escalate into owner-acting formal delegations.
    return { kind: 'peer_mail', peerNote: null }
  }

  const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
  const scrub = (raw: string) => scrubDirectToolText(raw, vaultSecrets)
  const safeSubject = input.subject?.trim() ? scrub(input.subject.trim()) : undefined
  const safeBody = input.body?.trim() ? scrub(input.body.trim()) : ''

  const store = runtime.pelagoOrg.store()
  const parentDelegationId = await resolveActiveParentDelegationId(
    store,
    senderBot.id,
    senderSessionId
  )
  const existingRows = await store.listDelegations({
    ...(parentDelegationId ? { parentDelegationId } : { botId: targetBot.id }),
    activeOnly: true,
    limit: 200
  })
  const given = existingRows.filter(
    (d) =>
      d.issuerBotId === senderBot.id &&
      d.assigneeBotId === targetBot.id &&
      d.parentDelegationId === parentDelegationId
  )
  const submittedMatches = given
    .filter((d) => d.status === 'submitted')
    .toSorted((a, b) => (b.settledAt ?? b.updatedAt) - (a.settledAt ?? a.updatedAt))

  if (submittedMatches.length === 1) {
    const match = submittedMatches[0]!
    const feedback = buildHandoffReworkFeedback(safeSubject, safeBody)
    const rejected = await runtime.pelagoOrg.supervisor.actOnDelegation({
      callerBot: senderBot,
      delegationId: match.delegationId,
      action: 'reject',
      feedback
    })
    if (rejected.status === 'in_progress') {
      runtime.pelagoOrg.armStallWatchdog()
    }
    const skippedNote = formatSkippedSharedFilesNote(rejected.skippedSharedFiles)
    const baseMsg =
      rejected.status === 'in_progress'
        ? `Returned ${targetBot.name}'s submitted task ${rejected.delegationId} for rework with your feedback (revision ${countedRevisions(rejected)}/${rejected.maxRevisions}). Pelago will wake you when it is resubmitted.`
        : `Existing submitted task ${rejected.delegationId} for ${targetBot.name} could not be sent back for another revision (${rejected.lastError ?? rejected.status}) and is now ${rejected.status}.`
    const message = skippedNote ? `${baseMsg} ${skippedNote}` : baseMsg
    return {
      kind: 'promoted',
      outcome: { kind: 'rework_requested', delegation: rejected, targetBot, message }
    }
  }

  if (submittedMatches.length >= 2) {
    const list = submittedMatches.map((d) => `${d.delegationId} (${d.title})`).join('; ')
    const actionHint = input.useNativeCollabTools
      ? 'Use `delegation_action` (`action: "reject"`, `delegation_id`, `feedback`) to return the specific task for rework, or `delegation_dispatch` to open a new task.'
      : 'Use `pelago bot delegation reject --id <D-xxx> --feedback "..."` (or `delegation_action`) to return the specific task for rework, or `pelago bot dispatch` to open a new task.'
    const message = `${targetBot.name} already has ${submittedMatches.length} submitted tasks awaiting your review under the same parent task: ${list}. Nothing was sent. ${actionHint}`
    return {
      kind: 'promoted',
      outcome: { kind: 'ambiguous_rework', candidates: submittedMatches, targetBot, message }
    }
  }

  const underWay = given.filter((d) => stillOpen(d) && sameChat(d.issuerSessionId, senderSessionId))
  if (underWay.length > 0) {
    const list = underWay.map((d) => `${d.delegationId} (${d.title})`).join('; ')
    const how = input.useNativeCollabTools
      ? 'pass it on with `delegation_progress` (`delegation_id`, `note`, `tells_everyone: true`); they have it at once. If it is a separate matter, hand it out with `delegation_dispatch`.'
      : 'pass it on with `pelago bot delegation progress --delegation <D-xxx> --note "..." --tells-everyone`; they have it at once. If it is a separate matter, hand it out with `pelago bot dispatch`.'
    const message = `${targetBot.name} is at work for you on ${list}. Nothing was sent yet: a second task about the same thing would have them do it twice. If this changes or adds to that work, ${how}`
    return {
      kind: 'promoted',
      outcome: { kind: 'under_way', candidates: underWay, targetBot, message }
    }
  }

  const title = deriveHandoffDelegationTitle(safeSubject, safeBody)
  const body = (safeBody || title).slice(0, MAX_DELEGATION_BODY_CHARS)
  runtime.pelagoOrg.armStallWatchdog()
  const delegation = await runtime.pelagoOrg.supervisor.dispatch({
    issuerBot: senderBot,
    issuerSessionId: senderSessionId,
    toBot: targetBot.id,
    title,
    body,
    ...(parentDelegationId ? { parentDelegationId } : {}),
    notifyPolicy: 'each'
  })
  const skippedNote = formatSkippedSharedFilesNote(delegation.skippedSharedFiles)
  const baseMsg = `Dispatched to ${targetBot.name} as formal task ${delegation.delegationId}. Pelago tracks progress and will wake you when it finishes or needs attention. ${HANDED_OUT_WORDS}`
  const message = skippedNote ? `${baseMsg} ${skippedNote}` : baseMsg
  return {
    kind: 'promoted',
    outcome: { kind: 'dispatched', delegation, targetBot, message }
  }
}
