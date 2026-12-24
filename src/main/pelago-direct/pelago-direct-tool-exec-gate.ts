// Execution-layer governance approval gate & TOCTOU verifier for Pelago Direct.
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import {
  classifyExecutionGovernanceGate,
  computeExecutionApprovalFingerprint
} from './pelago-direct-governance-policy'
import { sanitizeMcpSingleLineLabel } from './pelago-direct-mcp-schema'
import type { PendingDirectToolCall } from './pelago-direct-stream-iteration'
import type { DirectToolDispatchContext } from './pelago-direct-tool-dispatch'
import {
  buildPreApprovalFileDiffPreview,
  isCompanyBotContext,
  readDirectArgStr,
  resolveFileTargetForAudit
} from './pelago-direct-tool-exec-audit'
import {
  classifyWebAccessGovernanceGate,
  extractWebAccessProposalFields
} from './pelago-direct-web-governance'
import { isPelagoDirectWebToolName } from './pelago-direct-web-tool-defs'
import {
  hasVaultPrecheckDrifted,
  precheckAndAuditVaultProxy,
  toPinnedVaultApprovalState,
  type PinnedVaultApprovalState,
  type VaultProxyPrecheckSuccess
} from './pelago-direct-vault-precheck'
import { runA2aDelegatePrecheck } from './pelago-direct-a2a-governance'
import type { PelagoDirectA2aPrecheckSuccess } from './pelago-direct-collab-a2a-ops'
import {
  extractBrowserActionProposalFields,
  verifyPostApprovalBrowserToctou
} from './pelago-direct-browser-governance'
import type { ControlledBrowserPinnedTargetExpectation } from './pelago-direct-browser-port'
import { extractVaultProxyProposalFields } from './pelago-direct-vault-governance'
import { isPelagoDirectVaultProxyToolName } from './pelago-direct-vault-tool-defs'

export {
  capturePreExecutionAuditState,
  recordPostExecutionAudit,
  type PreExecutionAuditState
} from './pelago-direct-tool-exec-audit'

export type ExecutionGateResult =
  | { kind: 'pass'; governancePolicy: PelagoGovernancePolicy }
  | {
      kind: 'approved'
      approvedProposalId?: string
      governancePolicy: PelagoGovernancePolicy
      pinnedVaultApproval?: PinnedVaultApprovalState | null
      pinnedBrowserTarget?: ControlledBrowserPinnedTargetExpectation | null
      pinnedA2aAnchor?: string | null
    }
  | { kind: 'deny'; reason: string }
  | { kind: 'interrupted'; message: string }

/** Evaluates Company Mode A/B/C execution governance and pauses for Founder Inbox / IM approval when required. */
export async function evaluateExecutionGovernanceGate(
  call: PendingDirectToolCall,
  parsedArgs: Record<string, unknown>,
  ctx: DirectToolDispatchContext,
  isAuthorizedSharedDeliverableMutation: boolean
): Promise<ExecutionGateResult> {
  const isCompanyBot = isCompanyBotContext(ctx)
  if (!isCompanyBot) {
    return { kind: 'pass', governancePolicy: 'balanced' }
  }
  // Standalone unit tests without `pelagoDirectCollab` continue using standard `classifyDirectToolPolicy`;
  // once `pelagoDirectCollab` is attached, fail CLOSED if `executionGovernance` is missing when governance asks.
  if (!ctx.pelagoDirectCollab) {
    return { kind: 'pass', governancePolicy: 'balanced' }
  }

  const governancePolicy: PelagoGovernancePolicy = await ctx.pelagoDirectCollab
    .readGovernancePolicy()
    .catch(() => 'approval')
  const mcpMeta = ctx.mcpToolMeta?.get(call.name)
  const bridge = ctx.pelagoDirectCollab.executionGovernance
  let isIsolatedGitWorktree = false
  let preGitCheck: Awaited<ReturnType<NonNullable<typeof bridge>['capturePreGitCommit']>> = null
  const shellCwd = call.name === 'run_shell' ? readDirectArgStr(parsedArgs, 'cwd') || undefined : undefined
  if (call.name === 'run_shell' && ctx.worktreeId && bridge) {
    const rawCmd = readDirectArgStr(parsedArgs, 'command')
    if (rawCmd) {
      preGitCheck = await bridge
        .capturePreGitCommit({ command: rawCmd, worktreeId: ctx.worktreeId, cwd: shellCwd })
        .catch(() => null)
      isIsolatedGitWorktree = preGitCheck !== null
    }
  }
  const decision = classifyExecutionGovernanceGate({
    toolName: call.name,
    args: parsedArgs,
    sessionId: ctx.sessionId,
    governancePolicy,
    permissionMode: ctx.permissionMode,
    isCompanyBot,
    isStructuredWorkerSession: ctx.isStructuredWorkerSession === true,
    isIsolatedGitWorktree,
    actsForOwner: ctx.actsForOwner === true,
    allowAutonomousA2a: ctx.allowAutonomousA2a,
    isAuthorizedSharedDeliverableWrite: isAuthorizedSharedDeliverableMutation,
    mcpMeta,
    webAccessPolicy: ctx.webAccessPolicy,
    vaultSecrets: ctx.secrets
  })

  if (decision.mode === 'pass') {
    const actorBotId = ctx.botId ?? ctx.initialBotId ?? undefined
    if (actorBotId && bridge?.isBotActive && !bridge.isBotActive(actorBotId)) {
      return { kind: 'deny', reason: 'Employee is currently paused or unavailable; refusing to execute.' }
    }
    return { kind: 'pass', governancePolicy }
  }
  if (decision.mode === 'deny') { return { kind: 'deny', reason: decision.reason } }
  if (!bridge) {
    return { kind: 'deny', reason: 'Execution governance approval bridge is unavailable; refusing unapproved action.' }
  }

  let precheckedVault: VaultProxyPrecheckSuccess | null = null
  if (isPelagoDirectVaultProxyToolName(call.name)) {
    const pre = await precheckAndAuditVaultProxy({
      args: parsedArgs, ctx: { ...ctx, vaultSecrets: ctx.secrets }, baseSecrets: ctx.secrets,
      auditReason: 'precheck_denied', actorBotId: ctx.botId ?? ctx.initialBotId ?? undefined
    })
    if (!pre.ok) { return { kind: 'deny', reason: pre.reason } }
    precheckedVault = pre
  }
  let precheckedA2a: PelagoDirectA2aPrecheckSuccess | null = null
  if (call.name === 'a2a_delegate') {
    const pre = await runA2aDelegatePrecheck({
      collab: ctx.pelagoDirectCollab, sessionId: ctx.sessionId, parsedArgs, secrets: ctx.secrets
    })
    if (!pre.ok) { return { kind: 'deny', reason: pre.reason } }
    precheckedA2a = pre.pre
  }

  const isFsMutation =
    call.name === 'write_file' || call.name === 'edit_file' || call.name === 'delete_file'
  const resolvedResult = isFsMutation
    ? await resolveFileTargetForAudit(call.name, parsedArgs, ctx)
    : null
  if (resolvedResult && !resolvedResult.ok && resolvedResult.sandboxError) {
    // Reject sandbox-forbidden paths immediately without spamming Founder Inbox / IM!
    return { kind: 'deny', reason: resolvedResult.sandboxError }
  }
  const resolvedFile = resolvedResult?.ok ? resolvedResult : null
  const preApprovalSnap = resolvedFile
    ? await bridge.capturePreFileSnapshot({
        absPath: resolvedFile.absPath,
        displayPath: resolvedFile.displayPath,
        isExternalSharedMutation: isAuthorizedSharedDeliverableMutation,
        isBotHomeSession: ctx.isBotHomeSession === true,
        worktreeId: ctx.worktreeId,
        readOnlyHashOnly: true
      })
    : null
  const diffPreview = resolvedFile
    ? await buildPreApprovalFileDiffPreview(
        call.name,
        parsedArgs,
        resolvedFile.absPath,
        resolvedFile.displayPath
      )
    : undefined

  const gitPriorAnchor =
    decision.action === 'exec.git_commit' && preGitCheck
      ? `${preGitCheck.branch}@${preGitCheck.beforeHeadOid}`
      : null
  const vaultPriorAnchor = precheckedVault
    ? JSON.stringify([precheckedVault.entryId, precheckedVault.entryUpdatedAt, precheckedVault.configFingerprint, precheckedVault.uploadFilesDigest])
    : null
  const a2aPriorAnchor = precheckedA2a?.toctouAnchor ?? null
  const browserFields = extractBrowserActionProposalFields(call.name, parsedArgs, ctx.sessionId)
  const fingerprint = computeExecutionApprovalFingerprint({
    sessionId: ctx.sessionId, toolName: call.name, targetPath: resolvedFile?.absPath ?? decision.targetId,
    argsJson: call.argsJson, priorSha256: preApprovalSnap?.sha256 ?? gitPriorAnchor ?? vaultPriorAnchor ?? a2aPriorAnchor ?? browserFields.priorAnchor ?? null
  })

  const actorBotId = ctx.botId ?? ctx.initialBotId ?? undefined
  const webFields = extractWebAccessProposalFields(call.name, parsedArgs)
  const browserProposalFields = { ...(browserFields.url ? { url: browserFields.url } : {}), ...(browserFields.domain ? { domain: browserFields.domain } : {}) }
  const a2aProposalFields = precheckedA2a
    ? { peerId: precheckedA2a.peerId, peerName: precheckedA2a.peerName, domain: precheckedA2a.endpointHost, ...(precheckedA2a.skillId ? { skillId: precheckedA2a.skillId } : {}) }
    : {}
  const vaultFields = isPelagoDirectVaultProxyToolName(call.name)
    ? {
        ...extractVaultProxyProposalFields(call.name, parsedArgs),
        ...(precheckedVault ? { vaultEntryId: precheckedVault.entryId, vaultEntryLabel: precheckedVault.entryLabel, httpMethod: precheckedVault.method, domain: precheckedVault.host } : {})
      }
    : {}
  const enrichedArgsPreview =
    precheckedA2a && decision.action === 'exec.a2a_invoke'
      ? `peer: ${precheckedA2a.peerName} (${precheckedA2a.peerId})${precheckedA2a.endpointHost ? ` @ ${precheckedA2a.endpointHost}` : ''}\n${decision.preview}`
      : decision.preview
  ctx.emitApprovalWaitNotice?.(
    precheckedA2a
      ? `Waiting for Founder approval before delegating to external A2A peer "${precheckedA2a.peerName}"${precheckedA2a.skillId ? ` (${precheckedA2a.skillId})` : ''}. Check Home Briefing, Org Governance, or IM.`
      : `Waiting for Founder approval (${decision.action}): ${decision.summary}.`
  )
  const approval = await bridge.requestApproval({
    sessionId: ctx.sessionId, botId: actorBotId, action: decision.action, toolName: call.name,
    targetId: resolvedFile?.displayPath ?? (precheckedVault ? `${precheckedVault.entryLabel}@${precheckedVault.host}` : precheckedA2a ? `${precheckedA2a.peerName}${precheckedA2a.skillId ? `/${precheckedA2a.skillId}` : ''}` : decision.targetId),
    summary: precheckedVault ? `Proxy ${precheckedVault.method} ${precheckedVault.host} via ${precheckedVault.entryLabel}` : precheckedA2a ? `Delegate cross-team A2A task to ${precheckedA2a.peerName}${precheckedA2a.skillId ? ` (${precheckedA2a.skillId})` : ''}` : decision.summary,
    impactSummary: decision.impactSummary, irreversible: decision.irreversible || preApprovalSnap?.irreversible === true,
    ...(resolvedFile ? { targetPath: resolvedFile.absPath, displayPath: resolvedFile.displayPath } : {}),
    ...(call.name === 'run_shell' ? { command: readDirectArgStr(parsedArgs, 'command'), cwd: readDirectArgStr(parsedArgs, 'cwd') || undefined } : {}),
    ...(mcpMeta ? { mcpServer: sanitizeMcpSingleLineLabel(mcpMeta.serverName, 64) || 'mcp', mcpTool: mcpMeta.displayToolName } : {}),
    ...webFields, ...browserProposalFields, ...a2aProposalFields, ...vaultFields, argsPreview: enrichedArgsPreview,
    ...(diffPreview ? { diffPreview } : {}), fingerprint, priorSha256: preApprovalSnap?.sha256 ?? null,
    governancePolicy, extraSecrets: ctx.secrets, signal: ctx.signal
  })

  if (approval.interrupted || ctx.signal.aborted) {
    return {
      kind: 'interrupted',
      message: approval.note || 'Execution canceled while waiting for Founder approval.'
    }
  }
  if (!approval.approved) {
    const noteSuffix = approval.note ? `: ${approval.note}` : ''
    return {
      kind: 'deny',
      reason: `Founder rejected execution request${approval.proposalId ? ` (${approval.proposalId})` : ''}${noteSuffix}.`
    }
  }

  // Re-verify live bot active status & live web access policy after approval wait (TOCTOU guard).
  if (actorBotId && bridge.isBotActive && !bridge.isBotActive(actorBotId)) {
    return {
      kind: 'deny',
      reason: 'Employee was paused or removed while awaiting approval; refusing to execute.'
    }
  }
  if (isPelagoDirectWebToolName(call.name) && ctx.getWebAccessPolicy) {
    const liveWebPolicy = await ctx
      .getWebAccessPolicy()
      .catch(() => ({ enabled: false, allowedDomains: [], blockedDomains: [] }))
    const postDecision = classifyWebAccessGovernanceGate({
      toolName: call.name,
      args: parsedArgs,
      governancePolicy: 'balanced',
      actsForOwner: ctx.actsForOwner === true,
      webAccessPolicy: liveWebPolicy,
      vaultSecrets: ctx.secrets
    })
    if (postDecision?.mode === 'deny') {
      return { kind: 'deny', reason: postDecision.reason }
    }
  }
  const browserErr = await verifyPostApprovalBrowserToctou({
    toolName: call.name, args: parsedArgs, sessionId: ctx.sessionId, actsForOwner: ctx.actsForOwner === true,
    priorAnchor: browserFields.priorAnchor, webAccessPolicy: ctx.webAccessPolicy,
    getWebAccessPolicy: ctx.getWebAccessPolicy, vaultSecrets: ctx.secrets
  })
  if (browserErr) { return { kind: 'deny', reason: browserErr } }
  let pinnedVaultApproval: PinnedVaultApprovalState | null = null
  if (isPelagoDirectVaultProxyToolName(call.name)) {
    const postVault = await precheckAndAuditVaultProxy({
      args: parsedArgs, ctx: { ...ctx, vaultSecrets: ctx.secrets }, baseSecrets: ctx.secrets,
      auditReason: 'post_approval_revoked', actorBotId
    })
    if (!postVault.ok) { return { kind: 'deny', reason: postVault.reason } }
    if (precheckedVault && hasVaultPrecheckDrifted(precheckedVault, postVault)) {
      return {
        kind: 'deny',
        reason: 'Vault credential target or injection configuration changed while awaiting Founder approval; refusing stale proxy call.'
      }
    }
    pinnedVaultApproval = toPinnedVaultApprovalState(postVault)
  }
  let pinnedA2aAnchor: string | null = null
  if (call.name === 'a2a_delegate' && precheckedA2a) {
    const postA2a = await runA2aDelegatePrecheck({
      collab: ctx.pelagoDirectCollab, sessionId: ctx.sessionId, parsedArgs, secrets: ctx.secrets, skipRateLimitCheck: true
    })
    if (!postA2a.ok) { return { kind: 'deny', reason: postA2a.reason } }
    if (postA2a.pre.toctouAnchor !== precheckedA2a.toctouAnchor) {
      return {
        kind: 'deny',
        reason: 'External A2A peer endpoint or enabled status changed while awaiting Founder approval; refusing stale cross-team request.'
      }
    }
    pinnedA2aAnchor = postA2a.pre.toctouAnchor
  }

  // Fail-closed TOCTOU verification: re-resolve path & confirm file identity did not drift during wait.
  if (resolvedFile && preApprovalSnap) {
    const reResolved = await resolveFileTargetForAudit(call.name, parsedArgs, ctx)
    if (!reResolved.ok || reResolved.absPath !== resolvedFile.absPath) {
      return {
        kind: 'deny',
        reason: `Target path "${resolvedFile.displayPath}" changed while awaiting Founder approval; refusing stale operation.`
      }
    }
    const liveSnap = await bridge.capturePreFileSnapshot({
      absPath: reResolved.absPath,
      displayPath: reResolved.displayPath,
      isExternalSharedMutation: isAuthorizedSharedDeliverableMutation,
      isBotHomeSession: ctx.isBotHomeSession === true,
      worktreeId: ctx.worktreeId,
      readOnlyHashOnly: true
    })
    if (
      !liveSnap ||
      liveSnap.existed !== preApprovalSnap.existed ||
      liveSnap.sha256 !== preApprovalSnap.sha256 ||
      liveSnap.byteLength !== preApprovalSnap.byteLength
    ) {
      return {
        kind: 'deny',
        reason: `File "${resolvedFile.displayPath}" changed while awaiting Founder approval; refusing stale write. Please re-read and retry.`
      }
    }
  }

  if (decision.action === 'exec.git_commit') {
    const rawCmd = readDirectArgStr(parsedArgs, 'command')
    const liveGitCheck =
      preGitCheck && rawCmd && ctx.worktreeId
        ? await bridge
            .capturePreGitCommit({ command: rawCmd, worktreeId: ctx.worktreeId, cwd: shellCwd })
            .catch(() => null)
        : null
    if (
      !preGitCheck ||
      !liveGitCheck ||
      liveGitCheck.branch !== preGitCheck.branch ||
      liveGitCheck.beforeHeadOid !== preGitCheck.beforeHeadOid
    ) {
      return {
        kind: 'deny',
        reason:
          'Isolated git branch or HEAD commit changed while awaiting Founder approval; refusing stale commit.'
      }
    }
  }

  return {
    kind: 'approved',
    approvedProposalId: approval.proposalId,
    governancePolicy,
    ...(pinnedVaultApproval ? { pinnedVaultApproval } : {}),
    ...(browserFields.pinnedTarget ? { pinnedBrowserTarget: browserFields.pinnedTarget } : {}),
    ...(pinnedA2aAnchor ? { pinnedA2aAnchor } : {})
  }
}
