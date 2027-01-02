// Collaboration allowances for shared-folder writes: delegation rework, superior-handed file edits,
// and taking over another employee's unfinished delegation (never allowing parallel siblings to clobber each other).
import { basename } from 'node:path'
import type {
  PelagoDelegationRecord,
  PelagoDelegationStatus
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import { parseDelegationDeliverables } from './pelago-delegation-deliverables'
import { sameNormalizedPath } from './pelago-employee-file-undo-types'
import type { SharedFileAuthorInfo } from './pelago-shared-file-overwrite-rules'

const MAX_ANCESTOR_DEPTH = 16

const UNFINISHED_TAKEOVER_STATUSES = new Set<PelagoDelegationStatus>([
  'failed',
  'stalled',
  'escalated',
  'canceled',
  'rejected'
])

function delegationTextMentionsFile(del: PelagoDelegationRecord, absPath: string): boolean {
  const base = basename(absPath).trim().toLowerCase()
  if (!base) {
    return false
  }
  const normPosix = absPath.replaceAll('\\', '/').toLowerCase()
  for (const field of [del.title, del.body, del.feedback]) {
    if (!field) {
      continue
    }
    const low = field.replaceAll('\\', '/').toLowerCase()
    if (low.includes(normPosix) || low.includes(base)) {
      return true
    }
  }
  return false
}

function delegationSharedFilesMatch(del: PelagoDelegationRecord, absPath: string): boolean {
  return (del.sharedFiles ?? []).some(
    (file) =>
      sameNormalizedPath(file.path, absPath) ||
      Boolean(file.sourcePath && sameNormalizedPath(file.sourcePath, absPath))
  )
}

/** Whether this task's reports name the file as its work: the one that stands and those that were sent back. A file
 *  that only a corrected report named was taken back by the employee. What Pelago saved of a long report stays. */
export function delegationDeliverablesMatch(del: PelagoDelegationRecord, absPath: string): boolean {
  const standing = { resultJson: del.resultJson, correctedAt: undefined, isTooLate: undefined }
  return [standing, ...(del.revisionHistory ?? [])].some(
    (report) => {
      const { deliverablePaths, fullReportPath } = parseDelegationDeliverables(report.resultJson)
      return (
        (fullReportPath !== null && sameNormalizedPath(fullReportPath, absPath)) ||
        (report.correctedAt === undefined && !report.isTooLate &&
          deliverablePaths.some((path) => sameNormalizedPath(path, absPath)))
      )
    }
  )
}

export function delegationReferencesFile(del: PelagoDelegationRecord, absPath: string): boolean {
  return (
    delegationSharedFilesMatch(del, absPath) ||
    delegationTextMentionsFile(del, absPath) ||
    delegationDeliverablesMatch(del, absPath)
  )
}

/** Whether `del` is `taskId` or was handed out below it. */
function isWithinTask(
  del: PelagoDelegationRecord,
  taskId: string,
  byId: ReadonlyMap<string, PelagoDelegationRecord>
): boolean {
  let current: PelagoDelegationRecord | undefined = del
  for (let depth = 0; current && depth < MAX_ANCESTOR_DEPTH; depth += 1) {
    if (current.delegationId === taskId) {
      return true
    }
    current = current.parentDelegationId ? byId.get(current.parentDelegationId) : undefined
  }
  return false
}

/** The records say that an employee with no part in this task wrote what stands there: naming it in a report does not
 *  make it the task's work. */
function isWorkOfAnotherTask(
  del: PelagoDelegationRecord,
  author: SharedFileAuthorInfo,
  byId: ReadonlyMap<string, PelagoDelegationRecord>
): boolean {
  if (author.source !== 'audit' || author.botId === null || author.botId === del.assigneeBotId) {
    return false
  }
  if (author.delegationId !== null) {
    const writtenFor = byId.get(author.delegationId)
    return !writtenFor || !isWithinTask(writtenFor, del.delegationId, byId)
  }
  return ![...byId.values()].some(
    (other) => other.assigneeBotId === author.botId && isWithinTask(other, del.delegationId, byId)
  )
}

function delegationProducedFile(
  del: PelagoDelegationRecord,
  input: { author: SharedFileAuthorInfo; absPath: string; isChangedSince?: boolean },
  byId: ReadonlyMap<string, PelagoDelegationRecord>
): boolean {
  const { author, absPath } = input
  return (
    (author.delegationId !== null && author.delegationId === del.delegationId) ||
    (delegationDeliverablesMatch(del, absPath) &&
      (input.isChangedSince === true || !isWorkOfAnotherTask(del, author, byId)))
  )
}

function collectIssuerAncestors(
  del: PelagoDelegationRecord,
  byId: ReadonlyMap<string, PelagoDelegationRecord>
): { botIds: Set<string>; includesOwner: boolean } {
  const botIds = new Set<string>()
  let includesOwner = false
  let current: PelagoDelegationRecord | undefined = del
  for (let depth = 0; current && depth < MAX_ANCESTOR_DEPTH; depth += 1) {
    if (current.issuerBotId) {
      botIds.add(current.issuerBotId)
    } else {
      includesOwner = true
    }
    current = current.parentDelegationId ? byId.get(current.parentDelegationId) : undefined
  }
  return { botIds, includesOwner }
}

function isSameScopeTakeover(
  delB: PelagoDelegationRecord,
  delA: PelagoDelegationRecord,
  absPath: string
): boolean {
  if (delB.body.includes(delA.delegationId) || delB.title.includes(delA.delegationId)) {
    return true
  }
  if (delB.createdAt < delA.createdAt) {
    return false
  }
  const sameIssuer =
    delB.issuerBotId === delA.issuerBotId ||
    (delB.parentDelegationId !== null && delB.parentDelegationId === delA.parentDelegationId)
  if (!sameIssuer) {
    return false
  }
  if (delegationReferencesFile(delB, absPath)) {
    return true
  }
  return (
    delB.batchId !== null &&
    delB.batchId === delA.batchId &&
    delB.title.trim().toLowerCase() === delA.title.trim().toLowerCase()
  )
}

/**
 * Evaluates the three collaboration allowances:
 * 1. Rework on the same delegation (`revisionCount > 0` / revision history / rejected re-delivery).
 * 2. Subordinate editing a file handed by their superior under an active delegation (never parallel siblings).
 * 3. Taking over another employee's unfinished delegation (`failed`/`stalled`/`escalated`/`canceled`/`rejected`).
 */
export function evaluateDelegationOverwriteAllowance(input: {
  callerBotId: string
  sessionId: string
  absPath: string
  author: SharedFileAuthorInfo
  /** Somebody no record names changed the file after `author`; it may have been this very task, by a script. */
  isChangedSince?: boolean
  fileMtimeMs: number | null
  activeDelegation: PelagoDelegationRecord | null
  allDelegations: readonly PelagoDelegationRecord[]
}): 'delegation_rework' | 'delegation_handed' | 'delegation_takeover' | null {
  const byId = new Map<string, PelagoDelegationRecord>()
  for (const del of input.allDelegations) {
    byId.set(del.delegationId, del)
  }
  if (input.activeDelegation) {
    byId.set(input.activeDelegation.delegationId, input.activeDelegation)
  }
  const callerActive: PelagoDelegationRecord[] = input.activeDelegation
    ? [input.activeDelegation]
    : input.allDelegations.filter(
        (del) =>
          del.assigneeBotId === input.callerBotId &&
          (del.status === 'assigned' || del.status === 'in_progress' || del.status === 'rejected') &&
          (!del.assigneeSessionId || del.assigneeSessionId === input.sessionId)
      )
  if (callerActive.length === 0) {
    return null
  }
  for (const del of callerActive) {
    const isRework =
      del.revisionCount > 0 || (del.revisionHistory?.length ?? 0) > 0 || del.status === 'rejected'
    if (
      isRework &&
      (delegationProducedFile(del, input, byId) ||
        (delegationReferencesFile(del, input.absPath) &&
          (input.author.delegationId === del.delegationId || input.author.botId === input.callerBotId)))
    ) {
      return 'delegation_rework'
    }
  }
  for (const del of callerActive) {
    if (!delegationReferencesFile(del, input.absPath)) {
      continue
    }
    const issuers = collectIssuerAncestors(del, byId)
    if (input.author.botId !== null && issuers.botIds.has(input.author.botId)) {
      return 'delegation_handed'
    }
    if (input.author.actorKind === 'owner' && issuers.includesOwner) {
      return 'delegation_handed'
    }
    if (
      input.author.source === 'unknown' &&
      delegationSharedFilesMatch(del, input.absPath) &&
      (input.fileMtimeMs === null || input.fileMtimeMs <= del.createdAt + 2_000)
    ) {
      return 'delegation_handed'
    }
  }
  for (const delB of callerActive) {
    for (const delA of input.allDelegations) {
      if (
        delA.delegationId === delB.delegationId ||
        !UNFINISHED_TAKEOVER_STATUSES.has(delA.status)
      ) {
        continue
      }
      const producedByA =
        delegationProducedFile(delA, input, byId) ||
        (input.author.botId !== null &&
          delA.assigneeBotId === input.author.botId &&
          delegationReferencesFile(delA, input.absPath))
      if (producedByA && isSameScopeTakeover(delB, delA, input.absPath)) {
        return 'delegation_takeover'
      }
    }
  }
  return null
}
