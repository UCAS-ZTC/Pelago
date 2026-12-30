// Peer handoff (`purpose === 'handoff'`) auto-carry staging (`received/<messageId>/`) and 7-day cleanup.
import type { Bot } from '../../../shared/bot-types'
import type {
  PelagoDelegationRecord,
  PelagoDelegationSharedFile,
  PelagoDelegationSkippedSharedFile
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { OrchestrationDb } from '../../runtime/orchestration/db/orchestration-db'
import type { BotRequestRecord } from '../bot-request-view'
import { stageDelegationSharedFiles } from './pelago-delegation-shared-files'
import {
  cleanupStagedDelegationSharedFiles,
  PELAGO_DELEGATION_SHARED_FILES_CLEANUP_MS,
  resolveOptionalBotsRoot
} from './pelago-delegation-shared-files-cleanup'
import { resolveRuntimeIssuerSharedFileReadScope } from './pelago-delegation-shared-files-scope'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import { formatSkippedSharedFilesNote, prepareHandedWorkAutoCarry } from './pelago-handed-file-carry'
import { mayContainFileReference } from './pelago-handed-file-refs'

export type BotRequestRecordWithSharedFiles = BotRequestRecord & {
  sharedFiles?: PelagoDelegationSharedFile[]
  sharedFilesCleanedAt?: number | null
}

export type PeerHandoffCarryResult = {
  deliveredSubject: string
  deliveredBody: string | undefined
  sharedFiles: PelagoDelegationSharedFile[]
  skippedSharedFiles: PelagoDelegationSkippedSharedFile[]
  rollback: () => Promise<void>
}

export function attachPeerHandoffCarryReceipt(
  baseNext: string,
  carry: PeerHandoffCarryResult | null
): {
  next: string
  extras: {
    sharedFiles?: PelagoDelegationSharedFile[]
    skippedSharedFiles?: PelagoDelegationSkippedSharedFile[]
  }
} {
  const skippedNote = formatSkippedSharedFilesNote(carry?.skippedSharedFiles)
  return {
    next: skippedNote ? `${baseNext} ${skippedNote}` : baseNext,
    extras: {
      ...(carry?.sharedFiles.length ? { sharedFiles: carry.sharedFiles } : {}),
      ...(carry?.skippedSharedFiles.length ? { skippedSharedFiles: carry.skippedSharedFiles } : {})
    }
  }
}

/** Stages issuer-readable files referenced in a peer handoff into `<targetHome>/received/<messageId>/` and rewrites text. */
export async function preparePeerHandoffCarriedFiles(args: {
  runtime: OrcaRuntimeService
  messageId: string
  issuerBot: Bot | null
  issuerSessionId: string | null
  issuerActsForOwner: boolean
  targetBot: Bot
  subject: string
  body: string | undefined
  botsRoot?: string | null
}): Promise<PeerHandoffCarryResult> {
  const noop: PeerHandoffCarryResult = {
    deliveredSubject: args.subject,
    deliveredBody: args.body,
    sharedFiles: [],
    skippedSharedFiles: [],
    rollback: async () => undefined
  }
  if (
    !args.issuerActsForOwner ||
    (args.issuerBot && args.issuerBot.id === args.targetBot.id) ||
    !mayContainFileReference([args.subject, args.body])
  ) {
    return noop
  }
  const botsRoot = resolveOptionalBotsRoot(args.botsRoot)
  if (!botsRoot) {
    return noop
  }
  const bots = args.runtime.bots?.list?.() ?? []
  const departments = (await args.runtime.pelagoOrg?.listDepartments?.().catch(() => [])) ?? []
  const resolveReadScope = async (bot: Bot, sessionId?: string | null) => {
    try {
      return await resolveRuntimeIssuerSharedFileReadScope(args.runtime, bot, sessionId)
    } catch {
      return null
    }
  }
  const plan = await prepareHandedWorkAutoCarry({
    fields: { subject: args.subject, body: args.body },
    issuerBot: args.issuerBot,
    issuerSessionId: args.issuerSessionId,
    assigneeBot: args.targetBot,
    botsRoot,
    bots,
    departments,
    resolveReadScope
  })
  if (plan.sourcesToStage.length === 0) {
    return { ...noop, skippedSharedFiles: plan.skipped }
  }
  let staged: PelagoDelegationSharedFile[] = []
  try {
    staged = await stageDelegationSharedFiles({
      sources: plan.sourcesToStage,
      delegationId: args.messageId,
      assigneeBot: args.targetBot,
      botsRoot
    })
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'failed to stage file'
    const extra = plan.sourcesToStage.map((s) => ({ path: s.targetPath, reason }))
    return { ...noop, skippedSharedFiles: [...plan.skipped, ...extra] }
  }
  const rewritten = plan.applyRewrites(staged)
  return {
    deliveredSubject: rewritten.subject ?? args.subject,
    deliveredBody: args.body === undefined ? undefined : (rewritten.body ?? args.body),
    sharedFiles: staged,
    skippedSharedFiles: plan.skipped,
    rollback: async () => {
      await cleanupStagedDelegationSharedFiles({
        files: staged,
        delegationId: args.messageId,
        botsRoot
      }).catch(() => undefined)
    }
  }
}

function toSqliteUtcTimestamp(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ')
}

/** Cleans Pelago-copied peer handoff files under `received/<messageId>/` once settled for >= 7 days. */
export async function sweepExpiredPeerHandoffSharedFiles(
  db: OrchestrationDb | null | undefined,
  botsRoot?: string | null,
  now = Date.now()
): Promise<number> {
  if (!db) {
    return 0
  }
  const cutoffIso = toSqliteUtcTimestamp(now - PELAGO_DELEGATION_SHARED_FILES_CLEANUP_MS)
  const rows = db.listExpiredPeerHandoffSharedFiles(cutoffIso)
  let cleaned = 0
  for (const row of rows) {
    let parsed: BotRequestRecordWithSharedFiles
    try {
      parsed = JSON.parse(row.record) as BotRequestRecordWithSharedFiles
    } catch {
      continue
    }
    const files = parsed.sharedFiles
    if (!Array.isArray(files) || files.length === 0) {
      continue
    }
    const res = await cleanupStagedDelegationSharedFiles({
      files,
      delegationId: row.message_id,
      botsRoot
    }).catch(() => ({ cleanedAll: false, removedCount: 0 }))
    if (res.cleanedAll) {
      db.updateBotRequestRecord(row.message_id, JSON.stringify({ ...parsed, sharedFilesCleanedAt: now }))
      cleaned += 1
    }
  }
  return cleaned
}

/** Stages any newly referenced issuer-readable files from rework feedback and returns rewritten feedback + rollback list. */
export async function prepareAndStageReworkCarriedFiles(args: {
  deps: PelagoSupervisorDeps
  assignee: Bot
  record: PelagoDelegationRecord
  callerBot: Bot | null
  feedback: string | undefined
}): Promise<{
  deliveredFeedback: string | undefined
  newlyStaged: PelagoDelegationSharedFile[]
  mergedFiles: PelagoDelegationSharedFile[] | undefined
  skipped: PelagoDelegationSkippedSharedFile[]
}> {
  const existingFiles = args.record.sharedFilesCleanedAt ? undefined : args.record.sharedFiles
  if (!args.feedback || !mayContainFileReference([args.feedback])) {
    return { deliveredFeedback: args.feedback, newlyStaged: [], mergedFiles: existingFiles, skipped: [] }
  }
  const departments = args.deps.listDepartments ? await args.deps.listDepartments().catch(() => []) : undefined
  const plan = await prepareHandedWorkAutoCarry({
    fields: { feedback: args.feedback },
    issuerBot: args.callerBot,
    issuerSessionId: args.record.issuerSessionId,
    passesOnOwnerNamed: true,
    assigneeBot: args.assignee,
    botsRoot: args.deps.botsRoot,
    bots: args.deps.listBots(),
    departments,
    resolveReadScope: args.deps.resolveIssuerReadScope,
    existingStaged: existingFiles
  })
  const newlyStaged =
    plan.sourcesToStage.length > 0
      ? await stageDelegationSharedFiles({
          sources: plan.sourcesToStage,
          delegationId: args.record.delegationId,
          assigneeBot: args.assignee,
          botsRoot: args.deps.botsRoot
        })
      : []
  const mergedFiles = newlyStaged.length > 0 ? [...(existingFiles ?? []), ...newlyStaged] : existingFiles
  return {
    deliveredFeedback: plan.applyRewrites(newlyStaged).feedback ?? args.feedback,
    newlyStaged,
    mergedFiles,
    skipped: plan.skipped
  }
}
