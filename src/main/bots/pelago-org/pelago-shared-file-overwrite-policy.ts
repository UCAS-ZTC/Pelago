// Evaluates whether a whole-file creation tool may write into a shared folder by querying ONLY existing
// records (file audits & undo snapshots, pelago-artifacts, delegations, and verified owner messages).
import { basename } from 'node:path'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import {
  collectVerifiedOwnerMessagesForMatter,
  type OwnerSaidSoDeps,
  type OwnerVerifiedMessage
} from './pelago-owner-said-so'
import {
  type AuditedAuthor,
  hydrateAuthorName,
  isSoleAuthor,
  readLiveFileMeta,
  resolveAuthorFromArtifacts,
  resolveAuthorFromAudits,
  resolveAuthorFromDelegations,
  suggestFreeSiblingFileName,
  UNKNOWN_SHARED_FILE_AUTHOR
} from './pelago-shared-file-author-lookup'
import {
  evaluateDelegationOverwriteAllowance,
  formatSharedFileCollisionMessage,
  matchesOwnerExplicitOverwrite,
  type SharedFileAuthorInfo,
  type SharedFileOverwriteDecision
} from './pelago-shared-file-overwrite-rules'

import { isStandingOrderFor } from './pelago-shared-file-standing-order'
import { type ReadOnce, recordsBefore, type SharedFileContentBefore } from './pelago-shared-file-content-before'

export { suggestFreeSiblingFileName }
export type { SharedFileAuthorInfo, SharedFileOverwriteDecision }

export type SharedFileWriteInspectInput = {
  absPath: string
  callerBotId: string
  sessionId: string
  turnId?: string
  toolName: string
  invokedViaEmployeeCli?: boolean
  isNativeOtherEngineWrite?: boolean
  /** When true (e.g. screenshot/download `mustBeNew`), existing files are always blocked with rich author + free name. */
  forceNewOnly?: boolean
  /** Before a file is taken away: only its one and only author counts, by the records of who wrote it. */
  forceSoleAuthor?: boolean
  /** After a command: whose it was with the content that stood there before it, not with what stands there now. */
  stoodBefore?: SharedFileContentBefore
  /** For many files at once: what is the same for all of them is read a single time. */
  once?: ReadOnce
  inFlightOrRecentAuthor?: SharedFileAuthorInfo | null
  reservedPathKeys?: ReadonlySet<string>
  readVerifiedOwnerMessages?: (sessionId: string, turnId?: string) => Promise<OwnerVerifiedMessage[]>
}

function ownerDepsForRuntime(runtime: OrcaRuntimeService): OwnerSaidSoDeps {
  return {
    readJournal: async (sid) => {
      const host = getStructuredAgentSessionHost()
      return host ? host.journalReads(sid) : null
    },
    findActiveDelegation: (sid) => runtime.pelagoOrg.findActiveDelegationForSession(sid).catch(() => null),
    getDelegation: (id) => runtime.pelagoOrg.store().getDelegation(id).catch(() => null)
  }
}

/**
 * Inspects an existing or in-flight target in a shared folder using existing Pelago stores only.
 * Never blocks when authorship records fail to read: allows writing and attaches a replacement note.
 */
export async function evaluateSharedFileWriteGuard(
  runtime: OrcaRuntimeService,
  input: SharedFileWriteInspectInput
): Promise<SharedFileOverwriteDecision> {
  const live = input.stoodBefore
    ? { exists: true as const, ...input.stoodBefore }
    : await readLiveFileMeta(input.absPath).catch(() => ({ exists: false as const }))
  const inFlightAuthor = hydrateAuthorName(runtime, input.inFlightOrRecentAuthor)

  if (!live.exists) {
    if (inFlightAuthor && inFlightAuthor.botId !== input.callerBotId) {
      const suggestedFileName = await suggestFreeSiblingFileName(input.absPath, input.reservedPathKeys)
      return {
        kind: 'block',
        suggestedFileName,
        author: inFlightAuthor,
        message: formatSharedFileCollisionMessage({
          fileName: basename(input.absPath),
          author: inFlightAuthor,
          suggestedFileName,
          toolName: input.toolName,
          invokedViaEmployeeCli: input.invokedViaEmployeeCli,
          isNativeOtherEngineWrite: input.isNativeOtherEngineWrite
        })
      }
    }
    return { kind: 'allow', reason: 'not_existing' }
  }

  if (input.forceSoleAuthor) {
    const audits = await runtime.pelagoOrg.listFileAudits(2000, basename(input.absPath)).catch(() => [])
    const { author, modifiedOutOfBand } = resolveAuthorFromAudits(runtime, audits, input.absPath, live.sha256)
    if (
      author?.botId === input.callerBotId && !modifiedOutOfBand &&
      isSoleAuthor(audits, input.absPath, input.callerBotId, live.sha256)
    ) {
      return { kind: 'allow', reason: 'self_authored' }
    }
    return { kind: 'block', message: '', suggestedFileName: '', author: author ?? UNKNOWN_SHARED_FILE_AUTHOR }
  }

  const once: ReadOnce = input.once ?? ((_name, read) => read())
  let auditReadFailed = false
  let auditLookup: AuditedAuthor = {
    author: null,
    modifiedOutOfBand: false
  }
  try {
    const listed = await runtime.pelagoOrg.listFileAudits(2000, basename(input.absPath))
    const audits = input.stoodBefore ? recordsBefore(listed, input.stoodBefore) : listed
    auditLookup = resolveAuthorFromAudits(runtime, audits, input.absPath, live.sha256)
  } catch {
    auditReadFailed = true
  }

  if (auditReadFailed && !input.forceNewOnly && !(inFlightAuthor && inFlightAuthor.botId !== input.callerBotId)) {
    return {
      kind: 'allow_records_unavailable',
      note: 'Note: could not read file authorship records, so this replaced the existing file.'
    }
  }

  let delegationReadFailed = false
  let allDelegations: PelagoDelegationRecord[] = []
  let activeDelegation: PelagoDelegationRecord | null = null
  try {
    const [listed, active] = await once('delegations', () =>
      Promise.all([
        runtime.pelagoOrg.listDelegations({ limit: 200 }),
        runtime.pelagoOrg.findActiveDelegationForSession(input.sessionId)
      ])
    )
    allDelegations = listed
    activeDelegation = active
  } catch {
    delegationReadFailed = true
  }

  let author = auditLookup.author
  if (!author && !auditLookup.modifiedOutOfBand) {
    author = await resolveAuthorFromArtifacts(runtime, input.absPath).catch(() => null)
  }
  if (!author && !auditLookup.modifiedOutOfBand && !delegationReadFailed) {
    author = resolveAuthorFromDelegations(runtime, allDelegations, input.absPath)
  }
  if (!author && !auditLookup.modifiedOutOfBand && inFlightAuthor) {
    author = inFlightAuthor
  }
  // Its own file, which somebody else may have changed since: not its own to replace.
  const isOwnNoMore = auditLookup.modifiedOutOfBand && author?.botId === input.callerBotId
  const isOwnChangedSince = auditLookup.leftBy?.botId === input.callerBotId
  const effectiveAuthor = isOwnNoMore ? UNKNOWN_SHARED_FILE_AUTHOR : (author ?? UNKNOWN_SHARED_FILE_AUTHOR)

  if (!input.forceNewOnly) {
    if (effectiveAuthor.botId !== null && effectiveAuthor.botId === input.callerBotId) {
      return { kind: 'allow', reason: 'self_authored' }
    }
    const { readVerifiedOwnerMessages: readMessages, sessionId, turnId } = input
    const ownerMessages = await once('messages', () =>
      readMessages
        ? readMessages(sessionId, turnId)
        : collectVerifiedOwnerMessagesForMatter(sessionId, ownerDepsForRuntime(runtime), turnId)
    ).catch(() => [])
    if (matchesOwnerExplicitOverwrite(ownerMessages, input.absPath)) {
      return { kind: 'allow', reason: 'owner_explicit' }
    }
    if (!delegationReadFailed) {
      const delegated = evaluateDelegationOverwriteAllowance({
        callerBotId: input.callerBotId,
        sessionId: input.sessionId,
        absPath: input.absPath,
        author: effectiveAuthor,
        isChangedSince: auditLookup.modifiedOutOfBand,
        fileMtimeMs: live.mtimeMs,
        activeDelegation,
        allDelegations
      })
      if (delegated) {
        return { kind: 'allow', reason: delegated }
      }
    } else {
      return {
        kind: 'allow_records_unavailable',
        note: 'Note: could not read delegation records to verify ownership, so this replaced the existing file.'
      }
    }
    // Nobody is on record for it, as for what an employee handed in before 0.2.23 with a plain command. What stands
    // there is saved, so it has to be readable.
    if (!author && !auditLookup.modifiedOutOfBand && live.sha256 !== null) {
      return { kind: 'allow', reason: 'no_record' }
    }
    if (isOwnChangedSince && (await isStandingOrderFor(runtime, input.sessionId, input.absPath))) {
      return { kind: 'allow', reason: 'standing_order' }
    }
  }

  const suggestedFileName = await suggestFreeSiblingFileName(input.absPath, input.reservedPathKeys)
  return {
    kind: 'block',
    suggestedFileName,
    author: effectiveAuthor,
    message: formatSharedFileCollisionMessage({
      fileName: basename(input.absPath),
      author: effectiveAuthor,
      suggestedFileName,
      toolName: input.toolName,
      invokedViaEmployeeCli: input.invokedViaEmployeeCli,
      isNativeOtherEngineWrite: input.isNativeOtherEngineWrite,
      ...(isOwnChangedSince ? { changedSince: auditLookup.leftBy?.writtenAt ?? null } : {})
    })
  }
}
