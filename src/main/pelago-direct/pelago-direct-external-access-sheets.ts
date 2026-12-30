// Approval sheet builders, empty-file detector & one-shot CLI grant bridge for external access governance.
import type {
  PelagoExecFileBeforeSnapshot,
  PelagoExternalReadGrant,
  PelagoExternalWriteGrant
} from '../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import { evaluateExternalWriteAccess } from '../bots/owner-named-places/external-write-evaluate'
import { normalizeComparablePath } from '../bots/owner-named-places/owner-named-write-policy'
import { extractBrowserActionProposalFields } from './pelago-direct-browser-governance'
import type { PelagoDirectExecutionGovernanceBridge } from './pelago-direct-exec-governance-helpers'
import { applyDirectHashlineEditsToText, readDirectPriorForWrite } from './pelago-direct-file-io'
import { directFileToolVerb } from './pelago-direct-file-write-tools'
import { buildPreApprovalFileDiffPreview } from './pelago-direct-tool-exec-audit-preview'
import type { ExecutionGateResult } from './pelago-direct-tool-exec-gate'
import {
  buildExecutionApprovalRequest,
  refusalWords,
  requestExecutionApprovalWithNotices
} from './pelago-direct-tool-exec-proposal'
import type { PendingDirectToolCall } from './pelago-direct-stream-iteration'
import type { DirectToolDispatchContext } from './pelago-direct-tool-dispatch-helpers'
import { applyTextEditReplacement } from './workspace-bridge/direct-workspace-bridge'

const ONE_SHOT_CLI_TTL_MS = 60_000
const oneShotCliWriteGrants = new Map<string, { expiresAt: number; proposalId?: string }>()

function oneShotCliKey(sessionId: string, canonicalPath: string): string {
  return `${sessionId}\0${normalizeComparablePath(canonicalPath)}`
}

/** Registers a single-use CLI write pass after `employeeActionDesk` already obtained owner approval. */
export function grantEmployeeCliOneShotWrite(
  sessionId: string,
  canonicalPath: string,
  proposalId?: string
): void {
  const now = Date.now()
  if (oneShotCliWriteGrants.size > 200) {
    for (const [k, v] of oneShotCliWriteGrants) {
      if (v.expiresAt <= now) {
        oneShotCliWriteGrants.delete(k)
      }
    }
  }
  oneShotCliWriteGrants.set(oneShotCliKey(sessionId, canonicalPath), {
    expiresAt: now + ONE_SHOT_CLI_TTL_MS,
    proposalId
  })
}

/** Consumes a single-use CLI write pass for `(sessionId, canonicalPath)` if unexpired. */
export function consumeEmployeeCliOneShotWrite(
  sessionId: string,
  canonicalPath: string
): { proposalId?: string } | null {
  const key = oneShotCliKey(sessionId, canonicalPath)
  const hit = oneShotCliWriteGrants.get(key)
  if (!hit) {
    return null
  }
  oneShotCliWriteGrants.delete(key)
  return hit.expiresAt > Date.now() ? { proposalId: hit.proposalId } : null
}

/** Detects whether `write_file` or `edit_file` would empty a previously non-empty file. */
export async function doesDirectToolEmptyExistingFile(
  toolName: string,
  parsedArgs: Record<string, unknown>,
  canonicalPath: string
): Promise<boolean> {
  if (toolName === 'write_file') {
    return typeof parsedArgs.content === 'string' && parsedArgs.content.trim().length === 0
  }
  if (toolName !== 'edit_file') {
    return false
  }
  const prior = await readDirectPriorForWrite(canonicalPath, canonicalPath)
  if (prior.status !== 'text' || prior.text.trim().length === 0) {
    return false
  }
  if (Array.isArray(parsedArgs.hashline_edits)) {
    const applied = applyDirectHashlineEditsToText(canonicalPath, prior.text, parsedArgs.hashline_edits)
    return applied.ok && applied.content.trim().length === 0
  }
  if (typeof parsedArgs.old_text === 'string' && typeof parsedArgs.new_text === 'string' && parsedArgs.old_text) {
    const edited = applyTextEditReplacement(
      canonicalPath,
      prior.text,
      parsedArgs.old_text,
      parsedArgs.new_text,
      parsedArgs.replace_all === true
    )
    return !('errorText' in edited) && edited.after.trim().length === 0
  }
  return false
}

export async function askExternalReadSheet(args: {
  call: PendingDirectToolCall
  parsedArgs: Record<string, unknown>
  ctx: DirectToolDispatchContext
  bridge: PelagoDirectExecutionGovernanceBridge
  governancePolicy: PelagoGovernancePolicy
  actorBotId: string | undefined
  grant: PelagoExternalReadGrant
  rawPath: string
}): Promise<ExecutionGateResult> {
  const { call, parsedArgs, ctx, bridge, governancePolicy, actorBotId, grant, rawPath } = args
  const decision = {
    mode: 'governance_proposal' as const,
    action: 'exec.shell' as const,
    targetId: grant.path,
    summary:
      grant.kind === 'file'
        ? `View file ${grant.path} (read-only)`
        : `View folder ${grant.path} (read-only)`,
    irreversible: false,
    impactSummary:
      grant.kind === 'file'
        ? `View file ${grant.path} (read-only), and won't ask again in this chat.`
        : `View contents of ${grant.path} (read-only), and won't ask again in this chat.`,
    preview: rawPath
  }
  const { waitNotice, request } = buildExecutionApprovalRequest({
    call,
    parsedArgs,
    ctx,
    actorBotId,
    decision,
    governancePolicy,
    mcpMeta: undefined,
    resolvedFile: null,
    preApprovalSnap: null,
    preGitCheck: null,
    precheckedVault: null,
    server: null,
    precheckedA2a: null,
    browserFields: extractBrowserActionProposalFields(call.name, parsedArgs, ctx.sessionId),
    diffPreview: undefined,
    matterScope: null,
    externalReadGrant: grant
  })
  const approval = await requestExecutionApprovalWithNotices({
    bridge,
    ctx,
    decision,
    waitNotice,
    request,
    precheckedA2a: null
  })
  if (approval.interrupted || ctx.signal.aborted) {
    return { kind: 'interrupted', message: approval.note || 'Execution canceled while waiting for approval.' }
  }
  if (!approval.approved) {
    return { kind: 'deny', reason: refusalWords(approval), ...(approval.note?.trim() ? { reasonFromPerson: true } : {}) }
  }
  return {
    kind: 'approved',
    approvedProposalId: approval.proposalId,
    grantedExternalRead: grant,
    governancePolicy
  }
}

export async function askExternalWriteOrDeleteSheet(args: {
  call: PendingDirectToolCall
  parsedArgs: Record<string, unknown>
  ctx: DirectToolDispatchContext
  bridge: PelagoDirectExecutionGovernanceBridge
  governancePolicy: PelagoGovernancePolicy
  actorBotId: string | undefined
  canonicalPath: string
  displayPath: string
  isDelete: boolean
  preSnap: PelagoExecFileBeforeSnapshot | null
  externalWriteGrant?: PelagoExternalWriteGrant
  irreversibleReason?: string
}): Promise<ExecutionGateResult> {
  const {
    call, parsedArgs, ctx, bridge, governancePolicy, actorBotId,
    canonicalPath, displayPath, isDelete, preSnap, externalWriteGrant, irreversibleReason
  } = args
  const irreversible = Boolean(irreversibleReason) || preSnap === null || preSnap.irreversible === true
  const effectiveGrant = !isDelete && !irreversible ? externalWriteGrant : undefined
  const action = isDelete ? ('exec.file_delete' as const) : ('exec.file_write' as const)
  const decision = {
    mode: 'governance_proposal' as const,
    action,
    targetId: effectiveGrant?.path ?? displayPath,
    summary: isDelete ? `Delete file ${displayPath}` : `${directFileToolVerb(call.name)} file ${displayPath}`,
    irreversible,
    impactSummary:
      irreversibleReason ??
      (preSnap === null
        ? 'Could not save a backup before editing; this change cannot be undone.'
        : preSnap.snapshotOmittedReason === 'exceeds_max_bytes'
          ? 'This file is too large to back up; changing it cannot be undone.'
          : isDelete
            ? 'File deletion will be snapshotted prior to removal and can be rolled back.'
            : 'A pre-write snapshot will be captured so this file change can be rolled back in 1 click.'),
    preview: displayPath
  }
  const diffPreview = isDelete
    ? undefined
    : await buildPreApprovalFileDiffPreview(call.name, parsedArgs, canonicalPath, displayPath)
  const { waitNotice, request } = buildExecutionApprovalRequest({
    call, parsedArgs, ctx, actorBotId, decision, governancePolicy,
    mcpMeta: undefined,
    resolvedFile: { ok: true, absPath: canonicalPath, displayPath },
    preApprovalSnap: preSnap,
    preGitCheck: null, precheckedVault: null, server: null, precheckedA2a: null,
    browserFields: extractBrowserActionProposalFields(call.name, parsedArgs, ctx.sessionId),
    diffPreview, matterScope: null,
    externalWriteGrant: effectiveGrant ?? null
  })
  const approval = await requestExecutionApprovalWithNotices({
    bridge, ctx, decision, waitNotice, request, precheckedA2a: null
  })
  if (approval.interrupted || ctx.signal.aborted) {
    return { kind: 'interrupted', message: approval.note || 'Execution canceled while waiting for approval.' }
  }
  if (!approval.approved) {
    return { kind: 'deny', reason: refusalWords(approval), ...(approval.note?.trim() ? { reasonFromPerson: true } : {}) }
  }
  if (actorBotId && bridge.isBotActive && !bridge.isBotActive(actorBotId)) {
    return { kind: 'deny', reason: 'Employee was paused or removed while awaiting approval; refusing to execute.' }
  }
  const recheck = await evaluateExternalWriteAccess({
    rawPath: canonicalPath, launchDirectory: ctx.launchDirectory,
    writableAllowedDirs: ctx.writableAllowedDirs, sessionTempDirs: ctx.sessionTempDirs,
    externalWriteScope: ctx.externalWriteScope,
    actsForOwner: ctx.actsForOwner, readOnlyMode: ctx.readOnlyMode,
    access: isDelete ? 'delete' : 'write'
  })
  if (recheck.kind === 'forbidden' || recheck.kind === 'blocked_lock_or_readonly' || recheck.kind === 'missing') {
    return { kind: 'deny', reason: recheck.reason }
  }
  if (preSnap) {
    const liveSnap = await bridge.capturePreFileSnapshot({
      absPath: canonicalPath, displayPath, isExternalSharedMutation: false, isExternalOwnerPlace: true,
      isBotHomeSession: ctx.isBotHomeSession === true, worktreeId: ctx.worktreeId, readOnlyHashOnly: true
    })
    if (
      !liveSnap || liveSnap.existed !== preSnap.existed ||
      liveSnap.sha256 !== preSnap.sha256 || liveSnap.byteLength !== preSnap.byteLength
    ) {
      return { kind: 'deny', reason: `File "${displayPath}" changed while awaiting approval; refusing stale operation.` }
    }
  }
  return {
    kind: 'approved',
    approvedProposalId: approval.proposalId,
    ...(effectiveGrant ? { grantedExternalWrite: effectiveGrant } : {}),
    ...(!effectiveGrant && !isDelete ? { grantedOneShotWritePath: canonicalPath } : {}),
    ...(isDelete ? { grantedOneShotDeletePath: canonicalPath } : {}),
    preCapturedFileTarget: { absPath: canonicalPath, displayPath, before: preSnap },
    governancePolicy
  }
}

/** Formats summary & impact copy for chat-scoped `externalReadGrant` / `externalWriteGrant` proposals. */
export function formatExternalGrantProposalCopy(
  extRead?: PelagoExternalReadGrant | null,
  extWrite?: PelagoExternalWriteGrant | null
): {
  extGrant: PelagoExternalReadGrant | undefined
  extWriteGrant: PelagoExternalWriteGrant | undefined
  hasExtGrant: boolean
  summary: string | null
  impact: string | null
} {
  const extGrant = extRead ?? undefined
  const extWriteGrant = !extGrant ? (extWrite ?? undefined) : undefined
  const summary = extGrant
    ? extGrant.kind === 'file'
      ? `View file ${extGrant.path} (read-only)`
      : `View folder ${extGrant.path} (read-only)`
    : extWriteGrant
      ? extWriteGrant.kind === 'file'
        ? `Edit file ${extWriteGrant.path}`
        : `Edit files in ${extWriteGrant.path}`
      : null
  const impact = extGrant
    ? extGrant.kind === 'file'
      ? `View file ${extGrant.path} (read-only), and won't ask again in this chat.`
      : `View contents of ${extGrant.path} (read-only), and won't ask again in this chat.`
    : extWriteGrant
      ? extWriteGrant.kind === 'file'
        ? `Edit file ${extWriteGrant.path}. Every change can be undone, and won't ask again in this chat.`
        : `Edit files in ${extWriteGrant.path}. Every change can be undone, and won't ask again in this chat.`
      : null
  return { extGrant, extWriteGrant, hasExtGrant: Boolean(extGrant || extWriteGrant), summary, impact }
}
