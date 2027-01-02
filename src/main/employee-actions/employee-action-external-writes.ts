// Handles external (outside workspace + shared deliverables) read/write/delete verdicts for Antigravity & Codex.
import { randomUUID } from 'node:crypto'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import {
  evaluateExternalReadAccess,
  evaluateExternalWriteAccess
} from '../bots/owner-named-places/external-write-evaluate'
import { extractBrowserActionProposalFields } from '../pelago-direct/pelago-direct-browser-governance'
import { grantEmployeeCliOneShotWrite } from '../pelago-direct/pelago-direct-external-access-sheets'
import { resolveExternalDeletePreApproval } from '../pelago-direct/pelago-direct-external-delete-approval'
import type { DirectToolDispatchContext } from '../pelago-direct/pelago-direct-tool-dispatch-helpers'
import type { PreExecutionAuditState } from '../pelago-direct/pelago-direct-tool-exec-audit'
import {
  buildExecutionApprovalRequest,
  refusalWords,
  requestExecutionApprovalWithNotices
} from '../pelago-direct/pelago-direct-tool-exec-proposal'
import {
  employeeApprovalRefusal,
  type EmployeeActionAnswer,
  type EmployeeActionRequest
} from './employee-action'
import type { RecordedCall } from './employee-action-record'
import type { EmployeeToolCall } from './employee-action-rules'

export type ExternalEmployeeVerdict = {
  answer: 'ask-external'
  access: 'read' | 'write' | 'delete'
  paths: readonly string[]
  command?: string
  emptiesFile?: boolean
}

export function verdictsForExternalToolCheck(
  toolCheck: { access: 'read' | 'write'; badPath: string; externalChecks?: readonly { access: 'read' | 'write'; path: string }[] },
  command: string
): ExternalEmployeeVerdict[] {
  const checks = toolCheck.externalChecks ?? [{ access: toolCheck.access, path: toolCheck.badPath }]
  return checks.map((entry) => ({
    answer: 'ask-external' as const,
    access: entry.access,
    paths: [entry.path],
    command
  }))
}

export const pending = (call: EmployeeToolCall) => ({
  callId: `employee-action:${randomUUID()}`,
  name: call.tool,
  argsJson: JSON.stringify(call.args)
})

/** Evaluates every external verdict in order using the exact same rules as Pelago Direct. */
export async function handleExternalEmployeeActions(input: {
  verdicts: readonly ExternalEmployeeVerdict[]
  request: EmployeeActionRequest
  ctx: DirectToolDispatchContext
  governancePolicy: PelagoGovernancePolicy
}): Promise<
  | { kind: 'answer'; answer: EmployeeActionAnswer }
  | { kind: 'allow'; recorded: RecordedCall[] }
> {
  const { verdicts, request, ctx, governancePolicy } = input
  const bridge = ctx.pelagoDirectCollab?.executionGovernance
  const recorded: RecordedCall[] = []

  for (const verdict of verdicts) {
    const isCliCommand = Boolean(verdict.command)
    for (const rawPath of verdict.paths) {
      if (verdict.access === 'read') {
        const readEval = await evaluateExternalReadAccess({
          rawPath,
          launchDirectory: ctx.launchDirectory,
          writableAllowedDirs: ctx.writableAllowedDirs,
          readonlyAllowedDirs: ctx.readonlyAllowedDirs,
          readonlyAllowedFiles: ctx.readonlyAllowedFiles,
          externalWriteScope: ctx.externalWriteScope,
          subordinateHomes: ctx.subordinateHomes,
          sessionTempDirs: ctx.sessionTempDirs,
          actsForOwner: ctx.actsForOwner,
          readOnlyMode: ctx.readOnlyMode,
          sessionId: ctx.sessionId,
          allowTraversalAskOnce: true
        })
        if (readEval.kind === 'internal') {
          continue
        }
        if (readEval.kind === 'forbidden' || readEval.kind === 'missing') {
          return { kind: 'answer', answer: { kind: 'refuse', reason: readEval.reason } }
        }
        if (!bridge) {
          return { kind: 'answer', answer: { kind: 'ask-in-chat' } }
        }
        const call: EmployeeToolCall = isCliCommand
          ? { tool: 'run_shell', args: { command: verdict.command! } }
          : { tool: 'read_file', args: { path: readEval.resolvedPath } }
        const decision = {
          mode: 'governance_proposal' as const,
          action: 'exec.shell' as const,
          targetId: readEval.grant.path,
          summary:
            readEval.grant.kind === 'file'
              ? `View file ${readEval.grant.path} (read-only)`
              : `View folder ${readEval.grant.path} (read-only)`,
          irreversible: false,
          impactSummary:
            readEval.grant.kind === 'file'
              ? `View file ${readEval.grant.path} (read-only), and won't ask again in this chat.`
              : `View contents of ${readEval.grant.path} (read-only), and won't ask again in this chat.`,
          preview: rawPath
        }
        const { waitNotice, request: sheet } = buildExecutionApprovalRequest({
          call: pending(call), parsedArgs: call.args, ctx, actorBotId: ctx.botId,
          decision, governancePolicy, mcpMeta: undefined, resolvedFile: null,
          preApprovalSnap: null, preGitCheck: null, precheckedVault: null, server: null,
          precheckedA2a: null, browserFields: extractBrowserActionProposalFields('run_shell', {}, ctx.sessionId),
          diffPreview: undefined, matterScope: null, externalReadGrant: readEval.grant,
          boundary: 'outside_folder', boundaryTarget: readEval.grant.path,
          boundaryDetail: { actionKind: 'outside_folder_read', target: readEval.grant.path }
        })
        const approval = await requestExecutionApprovalWithNotices({
          bridge, ctx, decision, waitNotice, request: sheet, precheckedA2a: null
        })
        if (approval.interrupted || !approval.approved) {
          return {
            kind: 'answer',
            answer: employeeApprovalRefusal(refusalWords(approval), approval, request.signal.aborted)
          }
        }
        continue
      }

      const isDelete = verdict.access === 'delete'
      const evalRes = await evaluateExternalWriteAccess({
        rawPath,
        launchDirectory: ctx.launchDirectory,
        writableAllowedDirs: ctx.writableAllowedDirs,
        sessionTempDirs: ctx.sessionTempDirs,
        externalWriteScope: ctx.externalWriteScope,
        actsForOwner: ctx.actsForOwner,
        readOnlyMode: ctx.readOnlyMode,
        access: isDelete ? 'delete' : 'write',
        emptiesFile: verdict.emptiesFile === true,
        allowTraversalAskOnce: true
      })
      if (evalRes.kind === 'internal') {
        continue
      }
      if (
        evalRes.kind === 'forbidden' ||
        evalRes.kind === 'blocked_lock_or_readonly' ||
        evalRes.kind === 'missing'
      ) {
        return { kind: 'answer', answer: { kind: 'refuse', reason: evalRes.reason } }
      }
      if (!bridge) {
        return { kind: 'answer', answer: { kind: 'ask-in-chat' } }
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
      const preAudit: PreExecutionAuditState = {
        fileTarget: { absPath: evalRes.canonicalPath, displayPath: evalRes.displayPath, before: preSnap }
      }
      const toolName = isDelete ? 'delete_file' : 'write_file'
      const nativeCall: EmployeeToolCall = { tool: toolName, args: { path: evalRes.canonicalPath } }

      if (evalRes.kind === 'auto' && governancePolicy !== 'approval' && snapshotOk) {
        if (!isCliCommand) {
          recorded.push({ ...nativeCall, preAudit })
        }
        continue
      }

      const irreversible = !snapshotOk
      const externalWriteGrant =
        !isDelete && !irreversible && evalRes.kind === 'ask_write_grant' && governancePolicy !== 'approval'
          ? evalRes.grant
          : null
      const action = isDelete ? ('exec.file_delete' as const) : ('exec.file_write' as const)
      const sheetCall: EmployeeToolCall = isCliCommand
        ? { tool: 'run_shell', args: { command: verdict.command! } }
        : nativeCall
      const decision = {
        mode: 'governance_proposal' as const,
        action,
        targetId: externalWriteGrant?.path ?? evalRes.displayPath,
        summary: isDelete
          ? `Delete file ${evalRes.displayPath}`
          : `Edit file ${evalRes.displayPath}`,
        irreversible,
        impactSummary: !snapshotOk
          ? preSnap?.snapshotOmittedReason === 'exceeds_max_bytes'
            ? 'This file is too large to back up; changing it cannot be undone.'
            : 'Could not save a backup before editing; this change cannot be undone.'
          : isDelete
            ? 'File deletion will be snapshotted prior to removal and can be rolled back.'
            : 'A pre-write snapshot will be captured so this file change can be rolled back in 1 click.',
        preview: isCliCommand ? verdict.command! : evalRes.displayPath
      }
      const { deleteMatter, priorProposalId, ownerSaidSo } = await resolveExternalDeletePreApproval({
        isDelete, canonicalPath: evalRes.canonicalPath, displayPath: evalRes.displayPath, ctx, bridge, governancePolicy
      })
      const { waitNotice, request: sheet } = buildExecutionApprovalRequest({
        call: pending(sheetCall), parsedArgs: sheetCall.args, ctx, actorBotId: ctx.botId,
        decision, governancePolicy, mcpMeta: undefined,
        resolvedFile: { ok: true, absPath: evalRes.canonicalPath, displayPath: evalRes.displayPath },
        preApprovalSnap: preSnap, preGitCheck: null, precheckedVault: null, server: null,
        precheckedA2a: null, browserFields: extractBrowserActionProposalFields('run_shell', {}, ctx.sessionId),
        diffPreview: undefined, matterScope: deleteMatter, externalWriteGrant,
        boundary: isDelete ? 'lasting_delete' : 'outside_folder',
        boundaryTarget: externalWriteGrant?.path ?? evalRes.displayPath,
        boundaryDetail: { actionKind: isDelete ? 'lasting_delete' : 'outside_folder_write', target: externalWriteGrant?.path ?? evalRes.displayPath }
      })
      const approval =
        (priorProposalId ? { approved: true as const, proposalId: priorProposalId } : null) ??
        (ownerSaidSo ? { approved: true as const } : null) ??
        (await requestExecutionApprovalWithNotices({
          bridge, ctx, decision, waitNotice, request: sheet, precheckedA2a: null
        }))
      if (approval.interrupted || !approval.approved) {
        return {
          kind: 'answer',
          answer: employeeApprovalRefusal(refusalWords(approval), approval, request.signal.aborted)
        }
      }
      const recheck = await evaluateExternalWriteAccess({
        rawPath: evalRes.canonicalPath,
        launchDirectory: ctx.launchDirectory,
        writableAllowedDirs: ctx.writableAllowedDirs,
        sessionTempDirs: ctx.sessionTempDirs,
        externalWriteScope: ctx.externalWriteScope,
        actsForOwner: ctx.actsForOwner,
        readOnlyMode: ctx.readOnlyMode,
        access: isDelete ? 'delete' : 'write'
      })
      if (recheck.kind === 'forbidden' || recheck.kind === 'blocked_lock_or_readonly' || recheck.kind === 'missing') {
        return { kind: 'answer', answer: { kind: 'refuse', reason: recheck.reason } }
      }
      if (preSnap) {
        const liveSnap = await bridge.capturePreFileSnapshot({
          absPath: evalRes.canonicalPath,
          displayPath: evalRes.displayPath,
          isExternalSharedMutation: false,
          isExternalOwnerPlace: true,
          isBotHomeSession: ctx.isBotHomeSession === true,
          worktreeId: ctx.worktreeId,
          readOnlyHashOnly: true
        })
        if (
          !liveSnap ||
          liveSnap.existed !== preSnap.existed ||
          liveSnap.sha256 !== preSnap.sha256 ||
          liveSnap.byteLength !== preSnap.byteLength
        ) {
          return {
            kind: 'answer',
            answer: {
              kind: 'refuse',
              reason: `File "${evalRes.displayPath}" changed while awaiting approval; refusing stale operation.`
            }
          }
        }
      }
      if (isCliCommand && !externalWriteGrant && !isDelete) {
        grantEmployeeCliOneShotWrite(ctx.sessionId, evalRes.canonicalPath, approval.proposalId)
      }
      if (!isCliCommand) {
        recorded.push({
          ...nativeCall,
          approvedProposalId: approval.proposalId,
          ...(ownerSaidSo ? { ownerSaidSo } : {}),
          preAudit: {
            ...preAudit,
            ...(approval.proposalId ? { approvedProposalId: approval.proposalId } : {}),
            ...(ownerSaidSo ? { ownerSaidSo } : {})
          }
        })
      }
    }
  }
  return { kind: 'allow', recorded }
}
