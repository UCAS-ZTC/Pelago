// Execution governance gate for external (outside-workspace) reads, writes, and deletes in Pelago Direct.
import type {
  PelagoExternalReadGrant,
  PelagoExternalWriteGrant
} from '../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { OwnerSaidSoApproval } from '../bots/pelago-org/pelago-owner-said-so'
import type { WorkflowCallApproval } from '../bots/pelago-pipelines/pelago-workflow-tool-approval'
import {
  evaluateExternalReadAccess,
  evaluateExternalWriteAccess
} from '../bots/owner-named-places/external-write-evaluate'
import { registeredProjectFolders } from '../bots/pelago-registered-project-filter'
import type { ControlledBrowserPinnedTargetExpectation } from './pelago-direct-browser-port'
import type { PelagoDirectExecutionGovernanceBridge } from './pelago-direct-exec-governance-helpers'
import type { OrdinaryWorkScriptPin } from './pelago-direct-ordinary-work'
import { isOwnSessionOverflowFilePathSync } from './pelago-direct-overflow-check'
import { resolveSessionOverflowReadPath } from './pelago-direct-overflow-store'
import { PathSandboxError } from './pelago-direct-path-primitives'
import { directFileToolPath, isDirectFileChangeTool } from './pelago-direct-file-write-tools'
import {
  askExternalReadSheet,
  askExternalWriteOrDeleteSheet,
  consumeEmployeeCliOneShotWrite,
  doesDirectToolEmptyExistingFile
} from './pelago-direct-external-access-sheets'
import type { StandingPermissionApproval } from './pelago-direct-standing-approval'
import type { PendingDirectToolCall } from './pelago-direct-stream-iteration'
import type { DirectToolDispatchContext } from './pelago-direct-tool-dispatch-helpers'
import {
  isCompanyBotContext,
  readDirectArgStr,
  type PreExecutionAuditState
} from './pelago-direct-tool-exec-audit'
import type { PinnedVaultApprovalState } from './pelago-direct-vault-precheck'

export type ExecutionGateResult =
  | {
      kind: 'pass'
      governancePolicy: PelagoGovernancePolicy
      scriptPins?: readonly OrdinaryWorkScriptPin[]
    }
  | {
      kind: 'approved'
      approvedProposalId?: string
      /** The owner's yes to a workflow plan covered this call; no sheet was asked for. */
      workflowApproval?: WorkflowCallApproval
      /** A persistent standing permission covered this call; no sheet was asked for. */
      standingPermission?: StandingPermissionApproval
      /** The owner's verified words for this matter approved this boundary action without asking. */
      ownerSaidSo?: OwnerSaidSoApproval
      governancePolicy: PelagoGovernancePolicy
      pinnedVaultApproval?: PinnedVaultApprovalState | null
      pinnedBrowserTarget?: ControlledBrowserPinnedTargetExpectation | null
      pinnedA2aAnchor?: string | null
      grantedExternalRead?: PelagoExternalReadGrant
      grantedExternalWrite?: PelagoExternalWriteGrant
      grantedOneShotWritePath?: string
      grantedOneShotDeletePath?: string
      preCapturedFileTarget?: PreExecutionAuditState['fileTarget']
      scriptPins?: readonly OrdinaryWorkScriptPin[]
    }
  | { kind: 'deny'; reason: string; reasonFromPerson?: boolean; byPerson?: boolean }
  | { kind: 'interrupted'; message: string }

const EXTERNAL_READ_PATH_ARGS: Readonly<Record<string, string>> = {
  read_file: 'path',
  list_files: 'path',
  grep: 'path',
  extract_grounded: 'file_path',
  verify_presentation: 'path'
}

const EDIT_OFFICE_TOOLS = new Set(['edit_document', 'edit_spreadsheet', 'edit_presentation'])

/**
 * Evaluates external (outside workspace + shared deliverables) read/write/delete tool calls.
 * Returns `null` when the call is internal and should proceed through standard workspace governance.
 */
export async function evaluateExternalAccessGovernanceGate(args: {
  call: PendingDirectToolCall
  parsedArgs: Record<string, unknown>
  ctx: DirectToolDispatchContext
  bridge: PelagoDirectExecutionGovernanceBridge | undefined
  governancePolicy: PelagoGovernancePolicy
  actorBotId: string | undefined
}): Promise<ExecutionGateResult | null> {
  const { call, parsedArgs, ctx, bridge, governancePolicy, actorBotId } = args
  if (!isCompanyBotContext(ctx) || ctx.readOnlyMode != null) {
    return null
  }
  const readArgKey = EXTERNAL_READ_PATH_ARGS[call.name]
  if (readArgKey) {
    const rawReadPath = readDirectArgStr(parsedArgs, readArgKey)
    if (!rawReadPath || rawReadPath === '.') {
      return null
    }
    if (call.name === 'read_file') {
      try {
        const overflowRes = await resolveSessionOverflowReadPath(
          ctx.sessionId,
          rawReadPath,
          ctx.overflowBaseDir
        )
        if (overflowRes.kind === 'allowed') {
          return null
        }
      } catch (error) {
        if (error instanceof PathSandboxError) {
          return { kind: 'deny', reason: error.message }
        }
        return {
          kind: 'deny',
          reason: error instanceof Error ? error.message : 'This overflow file cannot be read.'
        }
      }
      if (isOwnSessionOverflowFilePathSync(ctx.sessionId, rawReadPath, ctx.overflowBaseDir)) {
        return null
      }
    }
    const extraListSearchDirs =
      call.name === 'list_files' || call.name === 'grep'
        ? registeredProjectFolders({ ...ctx, governancePolicy })
        : []
    const readEval = await evaluateExternalReadAccess({
      rawPath: rawReadPath,
      launchDirectory: ctx.launchDirectory,
      writableAllowedDirs: ctx.writableAllowedDirs,
      readonlyAllowedDirs:
        extraListSearchDirs.length > 0
          ? [...new Set([...(ctx.readonlyAllowedDirs ?? []), ...extraListSearchDirs])]
          : ctx.readonlyAllowedDirs,
      readonlyAllowedFiles: ctx.readonlyAllowedFiles,
      subordinateHomes: ctx.subordinateHomes,
      sessionTempDirs: ctx.sessionTempDirs,
      actsForOwner: ctx.actsForOwner,
      readOnlyMode: ctx.readOnlyMode,
      sessionId: ctx.sessionId
    })
    if (readEval.kind === 'internal') {
      return null
    }
    if (readEval.kind === 'forbidden' || readEval.kind === 'missing') {
      return { kind: 'deny', reason: readEval.reason }
    }
    if (!bridge) {
      return { kind: 'deny', reason: 'Execution governance approval bridge is unavailable.' }
    }
    return askExternalReadSheet({
      call, parsedArgs, ctx, bridge, governancePolicy, actorBotId,
      grant: readEval.grant, rawPath: rawReadPath
    })
  }

  if (!isDirectFileChangeTool(call.name)) {
    return null
  }
  const rawTarget = directFileToolPath(call.name, parsedArgs)
  if (!rawTarget) {
    return null
  }
  const isDelete = call.name === 'delete_file'
  let grantedSourceRead: PelagoExternalReadGrant | undefined
  if (EDIT_OFFICE_TOOLS.has(call.name) && readDirectArgStr(parsedArgs, 'save_as')) {
    const sourcePath = readDirectArgStr(parsedArgs, 'path')
    if (sourcePath) {
      const srcEval = await evaluateExternalReadAccess({
        rawPath: sourcePath,
        launchDirectory: ctx.launchDirectory,
        writableAllowedDirs: ctx.writableAllowedDirs,
        readonlyAllowedDirs: ctx.readonlyAllowedDirs,
        readonlyAllowedFiles: ctx.readonlyAllowedFiles,
        subordinateHomes: ctx.subordinateHomes,
        sessionTempDirs: ctx.sessionTempDirs,
        actsForOwner: ctx.actsForOwner,
        readOnlyMode: ctx.readOnlyMode
      })
      if (srcEval.kind === 'forbidden' || srcEval.kind === 'missing') {
        return { kind: 'deny', reason: srcEval.reason }
      }
      if (srcEval.kind === 'ask_read_grant') {
        if (!bridge) {
          return { kind: 'deny', reason: 'Execution governance approval bridge is unavailable.' }
        }
        const readGate = await askExternalReadSheet({
          call, parsedArgs, ctx, bridge, governancePolicy, actorBotId,
          grant: srcEval.grant, rawPath: sourcePath
        })
        if (readGate.kind !== 'approved') {
          return readGate
        }
        grantedSourceRead = readGate.grantedExternalRead
      }
    }
  }

  const probeEval = await evaluateExternalWriteAccess({
    rawPath: rawTarget,
    launchDirectory: ctx.launchDirectory,
    writableAllowedDirs: ctx.writableAllowedDirs,
    sessionTempDirs: ctx.sessionTempDirs,
    externalWriteScope: ctx.externalWriteScope,
    actsForOwner: ctx.actsForOwner,
    readOnlyMode: ctx.readOnlyMode,
    access: isDelete ? 'delete' : 'write'
  })
  if (probeEval.kind === 'internal') {
    return grantedSourceRead
      ? { kind: 'approved', grantedExternalRead: grantedSourceRead, governancePolicy }
      : null
  }
  if (
    probeEval.kind === 'forbidden' ||
    probeEval.kind === 'blocked_lock_or_readonly' ||
    probeEval.kind === 'missing'
  ) {
    return { kind: 'deny', reason: probeEval.reason }
  }

  const emptiesFile =
    !isDelete &&
    probeEval.existed &&
    (await doesDirectToolEmptyExistingFile(call.name, parsedArgs, probeEval.canonicalPath))
  const evalRes = emptiesFile
    ? await evaluateExternalWriteAccess({
        rawPath: rawTarget,
        launchDirectory: ctx.launchDirectory,
        writableAllowedDirs: ctx.writableAllowedDirs,
        sessionTempDirs: ctx.sessionTempDirs,
        externalWriteScope: ctx.externalWriteScope,
        actsForOwner: ctx.actsForOwner,
        readOnlyMode: ctx.readOnlyMode,
        access: 'write',
        emptiesFile: true
      })
    : probeEval
  if (
    evalRes.kind === 'internal' ||
    evalRes.kind === 'forbidden' ||
    evalRes.kind === 'blocked_lock_or_readonly' ||
    evalRes.kind === 'missing'
  ) {
    return evalRes.kind === 'internal' ? null : { kind: 'deny', reason: evalRes.reason }
  }
  if (!bridge) {
    return { kind: 'deny', reason: 'Execution governance approval bridge is unavailable.' }
  }

  const preSnap = await bridge.capturePreFileSnapshot({
    absPath: evalRes.canonicalPath,
    displayPath: evalRes.displayPath,
    isExternalSharedMutation: false,
    isExternalOwnerPlace: true,
    isBotHomeSession: ctx.isBotHomeSession === true,
    worktreeId: ctx.worktreeId,
    readOnlyHashOnly: false
  })
  const snapshotOk = preSnap !== null && preSnap.irreversible !== true
  const preCapturedFileTarget = {
    absPath: evalRes.canonicalPath,
    displayPath: evalRes.displayPath,
    before: preSnap
  }

  if (evalRes.kind === 'auto' && governancePolicy !== 'approval' && snapshotOk) {
    return {
      kind: 'approved',
      governancePolicy,
      ...(grantedSourceRead ? { grantedExternalRead: grantedSourceRead } : {}),
      preCapturedFileTarget
    }
  }

  // Avoid a second sheet when `employeeActionDesk` already got owner approval for this CLI write.
  if (ctx.invokedViaEmployeeCli === true && !isDelete && ctx.actsForOwner === true) {
    const cliPass = consumeEmployeeCliOneShotWrite(ctx.sessionId, evalRes.canonicalPath)
    if (cliPass) {
      return {
        kind: 'approved',
        approvedProposalId: cliPass.proposalId,
        grantedOneShotWritePath: evalRes.canonicalPath,
        ...(grantedSourceRead ? { grantedExternalRead: grantedSourceRead } : {}),
        preCapturedFileTarget,
        governancePolicy
      }
    }
  }

  const irreversibleReason = !snapshotOk
    ? preSnap?.snapshotOmittedReason === 'exceeds_max_bytes'
      ? 'This file is too large to back up; changing it cannot be undone.'
      : 'Could not save a backup before editing; this change cannot be undone.'
    : undefined
  const sheetRes = await askExternalWriteOrDeleteSheet({
    call, parsedArgs, ctx, bridge, governancePolicy, actorBotId,
    canonicalPath: evalRes.canonicalPath,
    displayPath: evalRes.displayPath,
    isDelete: evalRes.kind === 'ask_delete',
    preSnap,
    externalWriteGrant:
      evalRes.kind === 'ask_write_grant' && governancePolicy !== 'approval'
        ? evalRes.grant
        : undefined,
    irreversibleReason
  })
  if (sheetRes.kind === 'approved' && grantedSourceRead) {
    return { ...sheetRes, grantedExternalRead: grantedSourceRead }
  }
  return sheetRes
}
