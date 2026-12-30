// Post-approval fail-closed TOCTOU verification for Pelago Direct execution governance gates.
import type { PelagoExecutionGovernanceAction } from '../../shared/ztc-bots/pelago-governance-contract'
import { runA2aDelegatePrecheck } from './pelago-direct-a2a-governance'
import {
  verifyPostApprovalBrowserToctou,
  type extractBrowserActionProposalFields
} from './pelago-direct-browser-governance'
import type { PelagoDirectA2aPrecheckSuccess } from './pelago-direct-collab-a2a-ops'
import type { PelagoDirectCollabServices } from './pelago-direct-collab-types'
import type { PendingDirectToolCall } from './pelago-direct-stream-iteration'
import type { DirectToolDispatchContext } from './pelago-direct-tool-dispatch-helpers'
import { readDirectArgStr, resolveFileTargetForAudit } from './pelago-direct-tool-exec-audit'
import {
  verifyOrdinaryWorkScriptPins,
  type OrdinaryWorkScriptPin
} from './pelago-direct-ordinary-work'
import { checkServerCall, type ServerCall } from './pelago-direct-server-check'
import { pinnedServer, serverAnchor } from './pelago-direct-server-governance'
import {
  hasVaultPrecheckDrifted,
  precheckAndAuditVaultProxy,
  toPinnedVaultApprovalState,
  type PinnedVaultApprovalState,
  type VaultProxyPrecheckSuccess
} from './pelago-direct-vault-precheck'
import { isPelagoDirectVaultProxyToolName } from './pelago-direct-vault-tool-defs'
import { classifyWebAccessGovernanceGate } from './pelago-direct-web-governance'
import { isPelagoDirectWebToolName } from './pelago-direct-web-tool-defs'

type ExecutionGovernanceBridge = NonNullable<PelagoDirectCollabServices['executionGovernance']>

export async function verifyPostApprovalExecutionToctou(args: {
  call: PendingDirectToolCall
  parsedArgs: Record<string, unknown>
  ctx: DirectToolDispatchContext
  collab: PelagoDirectCollabServices
  bridge: ExecutionGovernanceBridge
  actorBotId: string | undefined
  decisionAction: PelagoExecutionGovernanceAction
  isAuthorizedSharedDeliverableMutation: boolean
  browserFields: ReturnType<typeof extractBrowserActionProposalFields>
  precheckedVault: VaultProxyPrecheckSuccess | null
  server: ServerCall | null
  precheckedA2a: PelagoDirectA2aPrecheckSuccess | null
  resolvedFile: { ok: true; absPath: string; displayPath: string } | null
  preApprovalSnap: Awaited<ReturnType<ExecutionGovernanceBridge['capturePreFileSnapshot']>> | null
  preGitCheck: Awaited<ReturnType<ExecutionGovernanceBridge['capturePreGitCommit']>>
  shellCwd: string | undefined
  preApprovalScriptPins?: readonly OrdinaryWorkScriptPin[]
}): Promise<
  | { ok: false; reason: string }
  | {
      ok: true
      pinnedVaultApproval: PinnedVaultApprovalState | null
      pinnedA2aAnchor: string | null
    }
> {
  const {
    call,
    parsedArgs,
    ctx,
    collab,
    bridge,
    actorBotId,
    decisionAction,
    isAuthorizedSharedDeliverableMutation,
    browserFields,
    precheckedVault,
    server,
    precheckedA2a,
    resolvedFile,
    preApprovalSnap,
    preGitCheck,
    shellCwd,
    preApprovalScriptPins
  } = args

  // Re-verify live bot active status & live web access policy after approval wait (TOCTOU guard).
  if (actorBotId && bridge.isBotActive && !bridge.isBotActive(actorBotId)) {
    return {
      ok: false,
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
      return { ok: false, reason: postDecision.reason }
    }
  }
  const browserErr = await verifyPostApprovalBrowserToctou({
    toolName: call.name,
    args: parsedArgs,
    sessionId: ctx.sessionId,
    actsForOwner: ctx.actsForOwner === true,
    priorAnchor: browserFields.priorAnchor,
    webAccessPolicy: ctx.webAccessPolicy,
    getWebAccessPolicy: ctx.getWebAccessPolicy,
    vaultSecrets: ctx.secrets
  })
  if (browserErr) {
    return { ok: false, reason: browserErr }
  }
  let pinnedVaultApproval: PinnedVaultApprovalState | null = null
  if (isPelagoDirectVaultProxyToolName(call.name)) {
    const postVault = await precheckAndAuditVaultProxy({
      args: parsedArgs,
      ctx: { ...ctx, vaultSecrets: ctx.secrets },
      baseSecrets: ctx.secrets,
      auditReason: 'post_approval_revoked',
      actorBotId
    })
    if (!postVault.ok) {
      return { ok: false, reason: postVault.reason }
    }
    if (precheckedVault && hasVaultPrecheckDrifted(precheckedVault, postVault)) {
      return {
        ok: false,
        reason:
          'Vault credential target or injection configuration changed while awaiting Founder approval; refusing stale proxy call.'
      }
    }
    pinnedVaultApproval = toPinnedVaultApprovalState(postVault)
  }
  if (server) {
    const now = await checkServerCall({ toolName: call.name, args: parsedArgs, ctx, baseSecrets: ctx.secrets })
    if (!now.ok || serverAnchor(now) !== serverAnchor(server)) {
      return { ok: false, reason: now.ok ? 'The server was changed while you waited for the answer. Try again.' : now.reason }
    }
    pinnedVaultApproval = pinnedServer(now)
  }
  let pinnedA2aAnchor: string | null = null
  if (call.name === 'a2a_delegate' && precheckedA2a) {
    const postA2a = await runA2aDelegatePrecheck({
      collab,
      sessionId: ctx.sessionId,
      parsedArgs,
      secrets: ctx.secrets,
      skipRateLimitCheck: true
    })
    if (!postA2a.ok) {
      return { ok: false, reason: postA2a.reason }
    }
    if (postA2a.pre.toctouAnchor !== precheckedA2a.toctouAnchor) {
      return {
        ok: false,
        reason:
          'External A2A peer endpoint or enabled status changed while awaiting Founder approval; refusing stale cross-team request.'
      }
    }
    pinnedA2aAnchor = postA2a.pre.toctouAnchor
  }

  // Fail-closed TOCTOU verification: re-resolve path & confirm file identity did not drift during wait.
  if (resolvedFile && preApprovalSnap) {
    const reResolved = await resolveFileTargetForAudit(call.name, parsedArgs, ctx)
    if (!reResolved.ok || reResolved.absPath !== resolvedFile.absPath) {
      return {
        ok: false,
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
        ok: false,
        reason: `File "${resolvedFile.displayPath}" changed while awaiting Founder approval; refusing stale write. Please re-read and retry.`
      }
    }
  }

  if (decisionAction === 'exec.git_commit') {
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
        ok: false,
        reason:
          'Isolated git branch or HEAD commit changed while awaiting Founder approval; refusing stale commit.'
      }
    }
  }

  if (preApprovalScriptPins && preApprovalScriptPins.length > 0) {
    const scriptErr = await verifyOrdinaryWorkScriptPins(preApprovalScriptPins, ctx)
    if (scriptErr) {
      return { ok: false, reason: scriptErr }
    }
  }

  return { ok: true, pinnedVaultApproval, pinnedA2aAnchor }
}
