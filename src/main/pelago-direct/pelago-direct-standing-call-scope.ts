// Shared matter-scope & standing-approval helpers used by Pelago Direct (balanced + autonomous) and other engines.
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import { inferExternalReadGrantForShellCommand } from '../bots/owner-named-places/external-read-grant-infer'
import { isActiveAutomationTrialSession } from '../automations/run-history/automation-run-result-registry'
import { inspectScriptsForSheet } from './pelago-direct-script-sheet'
import {
  classifyApprovalBoundary,
  isTrialAlwaysAskBoundary
} from './pelago-direct-approval-boundary'
import { extractBrowserActionProposalFields } from './pelago-direct-browser-governance'
import type { PelagoDirectA2aPrecheckSuccess } from './pelago-direct-collab-a2a-ops'
import type { PelagoDirectExecutionGovernanceBridge } from './pelago-direct-exec-governance-helpers'
import { resolveGitPushRepoContext } from './pelago-direct-git-push-context'
import type { ExecutionGovernanceDecision } from './pelago-direct-governance-policy'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import type { ServerCall } from './pelago-direct-server-check'
import { sentFileWords, serverMatterKey, serverOwnerRequest } from './pelago-direct-server-governance'
import {
  standingApprovalOf,
  standingOfferGrantForRequest,
  vaultMatterKeyOf,
  type StandingApproval
} from './pelago-direct-standing-approval'
import {
  autonomousStandingApprovalOf,
  resolveStandingCallMatterScope,
  resolveStandingCallScope
} from './pelago-direct-standing-scope-resolve'
import type { PendingDirectToolCall } from './pelago-direct-stream-iteration'
import type { DirectToolDispatchContext } from './pelago-direct-tool-dispatch-helpers'
import { buildPreApprovalFileDiffPreview, readDirectArgStr } from './pelago-direct-tool-exec-audit'
import {
  buildExecutionApprovalRequest,
  requestExecutionApprovalWithNotices
} from './pelago-direct-tool-exec-proposal'
import type { VaultProxyPrecheckSuccess } from './pelago-direct-vault-precheck'
import { withSharedFiles } from './pelago-direct-shared-shell-boundary'
import type { SharedShellVerdict } from './pelago-direct-shared-shell-gate'
import { extractWebAccessProposalFields } from './pelago-direct-web-governance'

export { autonomousStandingApprovalOf, resolveStandingCallMatterScope, resolveStandingCallScope }

/** Computes matter scope, standing approval, and sheet offer, requesting approval when no prior grant applies. */
export async function resolveOrRequestExecutionApproval(input: {
  call: PendingDirectToolCall
  parsedArgs: Record<string, unknown>
  ctx: DirectToolDispatchContext
  actorBotId: string | undefined
  bridge: PelagoDirectExecutionGovernanceBridge
  decision: Extract<ExecutionGovernanceDecision, { mode: 'governance_proposal' }>
  governancePolicy: PelagoGovernancePolicy
  mcpMeta: PelagoDirectMcpToolMeta | undefined
  resolvedFile: { ok: true; absPath: string; displayPath: string } | null
  preApprovalSnap: Awaited<ReturnType<PelagoDirectExecutionGovernanceBridge['capturePreFileSnapshot']>> | null
  preGitCheck: Awaited<ReturnType<PelagoDirectExecutionGovernanceBridge['capturePreGitCommit']>>
  precheckedVault: VaultProxyPrecheckSuccess | null
  server: ServerCall | null
  precheckedA2a: PelagoDirectA2aPrecheckSuccess | null
  filePath: string | null
  shellCwd: string | undefined
  shared?: SharedShellVerdict | null
}) {
  const { call, parsedArgs, ctx, actorBotId, bridge, decision, governancePolicy, mcpMeta } = input
  const shellCmd = readDirectArgStr(parsedArgs, 'command')
  const externalReadGrant =
    call.name === 'run_shell' && decision.action === 'exec.shell' && ctx.actsForOwner === true
      ? await inferExternalReadGrantForShellCommand(shellCmd, input.shellCwd, ctx).catch(() => null)
      : null
  const browserFields = extractBrowserActionProposalFields(call.name, parsedArgs, ctx.sessionId)
  const webFields = extractWebAccessProposalFields(call.name, parsedArgs)
  const gitContext =
    call.name === 'run_shell' && /\b(?:git|gh|glab)\b/i.test(shellCmd)
      ? await resolveGitPushRepoContext(ctx.launchDirectory, input.shellCwd, {
          command: shellCmd,
          scope: ctx
        }).catch(() => null)
      : null
  const byWords = classifyApprovalBoundary({
    inspectCommandScripts: inspectScriptsForSheet,
    toolName: call.name,
    action: decision.action,
    args: parsedArgs,
    command: shellCmd,
    cwd: input.shellCwd,
    domain: webFields.domain ?? browserFields.domain ?? input.precheckedVault?.host ?? input.server?.computer.host,
    url: webFields.url ?? browserFields.url,
    browserElementLabel: browserFields.elementLabel,
    browserElementRole: browserFields.elementRole,
    isMoneyPlace: browserFields.isMoneyPlace,
    channel: readDirectArgStr(parsedArgs, 'channel') || undefined,
    peerId: input.precheckedA2a?.peerId ?? (readDirectArgStr(parsedArgs, 'peer_id') || undefined),
    peerName: input.precheckedA2a?.peerName,
    vaultEntryLabel: input.precheckedVault?.entryLabel,
    mcpMeta,
    vaultMatterKey: vaultMatterKeyOf(input.precheckedVault, governancePolicy),
    serverMatterKey: serverMatterKey(input.server, governancePolicy),
    serverLabel: input.server?.name,
    ...(input.server?.work.do === 'send' ? { serverDetail: sentFileWords(input.server.work) } : {}),
    serverOwnerRequest: serverOwnerRequest(input.server),
    filePath: input.filePath,
    displayPath: input.resolvedFile?.displayPath ?? input.filePath ?? undefined,
    fileIrreversible: input.preApprovalSnap === null || input.preApprovalSnap.irreversible === true,
    externalReadGrant,
    governancePolicy,
    scope: ctx,
    gitContext
  })
  const classified = withSharedFiles(byWords, input.shared, governancePolicy)
  const matterScope = externalReadGrant ? null : classified.matterScope
  const isTrialRun = isActiveAutomationTrialSession(ctx.sessionId)
  const trialAlwaysAsk = isTrialAlwaysAskBoundary(classified)
  const standing = classified.takesOnlyOwn ? { approved: true as const } : await standingApprovalOf({
    bridge,
    sessionId: ctx.sessionId,
    botId: actorBotId,
    turnId: ctx.turnId,
    actsForOwner: ctx.actsForOwner,
    readOnlyMode: ctx.readOnlyMode,
    matterScope,
    ownerSaidSoRequest: externalReadGrant ? null : classified.ownerSaidSoRequest,
    mcpMeta,
    governancePolicy,
    vault: input.precheckedVault,
    isTrialRun,
    trialAlwaysAsk
  })
  const standingOffer = standingOfferGrantForRequest({
    matterScope,
    mcpMeta,
    governancePolicy,
    actsForOwner: ctx.actsForOwner
  })
  const diffPreview = input.resolvedFile
    ? await buildPreApprovalFileDiffPreview(
        call.name,
        parsedArgs,
        input.resolvedFile.absPath,
        input.resolvedFile.displayPath
      )
    : undefined
  const { waitNotice, request } = buildExecutionApprovalRequest({
    call,
    parsedArgs,
    ctx,
    actorBotId,
    decision,
    governancePolicy,
    mcpMeta,
    resolvedFile: input.resolvedFile,
    preApprovalSnap: input.preApprovalSnap,
    preGitCheck: input.preGitCheck,
    precheckedVault: input.precheckedVault,
    server: input.server,
    precheckedA2a: input.precheckedA2a,
    browserFields,
    diffPreview,
    matterScope,
    standingOffer,
    externalReadGrant,
    ...(classified.boundary ? { boundary: classified.boundary } : {}),
    ...(classified.boundaryTarget ? { boundaryTarget: classified.boundaryTarget } : {}),
    boundaryDetail: classified.boundaryDetail
  })
  const approval =
    standing ??
    (await requestExecutionApprovalWithNotices({
      bridge,
      ctx,
      decision,
      waitNotice,
      request,
      precheckedA2a: input.precheckedA2a
    }))
  return { standing: standing as StandingApproval | null, approval, browserFields }
}

/** Handles the `decision.mode === 'pass'` path in `autonomous` mode when direct tool policy would prompt in chat. */
export async function resolveAutonomousPassGate(input: {
  call: PendingDirectToolCall
  parsedArgs: Record<string, unknown>
  ctx: DirectToolDispatchContext
  actorBotId: string | undefined
  bridge: PelagoDirectExecutionGovernanceBridge | undefined
  mcpMeta: PelagoDirectMcpToolMeta | undefined
  shellCwd: string | undefined
  isAuthorizedSharedDeliverableMutation: boolean
  governancePolicy: PelagoGovernancePolicy
  directPolicyDecision?: 'allow' | 'ask'
}): Promise<
  | { kind: 'pass'; governancePolicy: PelagoGovernancePolicy }
  | {
      kind: 'approved'
      approvedProposalId?: string
      workflowApproval?: StandingApproval['workflowApproval']
      standingPermission?: StandingApproval['standingPermission']
      governancePolicy: PelagoGovernancePolicy
    }
> {
  if (
    input.governancePolicy === 'autonomous' &&
    input.directPolicyDecision === 'ask' &&
    input.bridge &&
    input.ctx.actsForOwner === true &&
    input.ctx.permissionMode !== 'full-access'
  ) {
    const auto = await autonomousStandingApprovalOf({
      call: input.call,
      parsedArgs: input.parsedArgs,
      ctx: input.ctx,
      actorBotId: input.actorBotId,
      bridge: input.bridge,
      mcpMeta: input.mcpMeta,
      shellCwd: input.shellCwd,
      isAuthorizedSharedDeliverableMutation: input.isAuthorizedSharedDeliverableMutation
    })
    if (auto) {
      return {
        kind: 'approved',
        approvedProposalId: auto.proposalId,
        ...(auto.workflowApproval ? { workflowApproval: auto.workflowApproval } : {}),
        ...(auto.standingPermission ? { standingPermission: auto.standingPermission } : {}),
        governancePolicy: input.governancePolicy
      }
    }
  }
  return { kind: 'pass', governancePolicy: input.governancePolicy }
}
