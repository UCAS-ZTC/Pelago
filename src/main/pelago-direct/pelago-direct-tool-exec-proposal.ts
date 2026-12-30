// Approval proposal payload builder for Pelago Direct execution governance gates.
import { normalizePelagoApprovalNoticePurpose } from '../../shared/agent-session/journal/pelago-approval-notice'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { extractBrowserActionProposalFields } from './pelago-direct-browser-governance'
import type { PelagoDirectA2aPrecheckSuccess } from './pelago-direct-collab-a2a-ops'
import type { PelagoDirectCollabServices } from './pelago-direct-collab-types'
import { canonicalCallArgs, computeExecutionCallKey } from './pelago-direct-call-key'
import {
  computeExecutionApprovalFingerprint,
  type ExecutionGovernanceDecision
} from './pelago-direct-governance-policy'
import type { MatterScope } from './pelago-direct-matter-scope'
import { sanitizeMcpSingleLineLabel, type PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import type { StandingOfferGrant } from './pelago-direct-standing-approval'
import type { PendingDirectToolCall } from './pelago-direct-stream-iteration'
import type { DirectToolDispatchContext } from './pelago-direct-tool-dispatch-helpers'
import { readDirectArgStr } from './pelago-direct-tool-exec-audit'
import type { ServerCall } from './pelago-direct-server-check'
import { serverAnchor, serverProposalFields } from './pelago-direct-server-governance'
import { extractVaultProxyProposalFields } from './pelago-direct-vault-governance'
import type { VaultProxyPrecheckSuccess } from './pelago-direct-vault-precheck'
import { isPelagoDirectVaultProxyToolName } from './pelago-direct-vault-tool-defs'
import { extractWebAccessProposalFields } from './pelago-direct-web-governance'

type ExecutionGovernanceBridge = NonNullable<PelagoDirectCollabServices['executionGovernance']>

export function buildExecutionApprovalRequest(args: {
  call: PendingDirectToolCall
  parsedArgs: Record<string, unknown>
  ctx: DirectToolDispatchContext
  actorBotId: string | undefined
  decision: Extract<ExecutionGovernanceDecision, { mode: 'governance_proposal' }>
  governancePolicy: PelagoGovernancePolicy
  mcpMeta: PelagoDirectMcpToolMeta | undefined
  resolvedFile: { ok: true; absPath: string; displayPath: string } | null
  preApprovalSnap: Awaited<ReturnType<ExecutionGovernanceBridge['capturePreFileSnapshot']>> | null
  preGitCheck: Awaited<ReturnType<ExecutionGovernanceBridge['capturePreGitCommit']>>
  precheckedVault: VaultProxyPrecheckSuccess | null
  server: ServerCall | null
  precheckedA2a: PelagoDirectA2aPrecheckSuccess | null
  browserFields: ReturnType<typeof extractBrowserActionProposalFields>
  diffPreview: string | undefined
  matterScope: MatterScope | null
  standingOffer?: StandingOfferGrant
}): {
  waitNotice: string
  request: Parameters<ExecutionGovernanceBridge['requestApproval']>[0]
} {
  const {
    call,
    parsedArgs,
    ctx,
    actorBotId,
    decision,
    governancePolicy,
    mcpMeta,
    resolvedFile,
    preApprovalSnap,
    preGitCheck,
    precheckedVault,
    server,
    precheckedA2a,
    browserFields,
    diffPreview,
    matterScope,
    standingOffer
  } = args

  const gitPriorAnchor =
    decision.action === 'exec.git_commit' && preGitCheck
      ? `${preGitCheck.branch}@${preGitCheck.beforeHeadOid}`
      : null
  const vaultPriorAnchor = precheckedVault
    ? JSON.stringify([
        precheckedVault.entryId,
        precheckedVault.entryUpdatedAt,
        precheckedVault.configFingerprint,
        precheckedVault.uploadFilesDigest
      ])
    : null
  const a2aPriorAnchor = precheckedA2a?.toctouAnchor ?? null
  const priorAnchor =
    preApprovalSnap?.sha256 ??
    gitPriorAnchor ??
    vaultPriorAnchor ??
    (server && serverAnchor(server)) ??
    a2aPriorAnchor ??
    browserFields.priorAnchor ??
    null
  const targetPathForKey = resolvedFile?.absPath ?? decision.targetId
  const fingerprint = computeExecutionApprovalFingerprint({
    sessionId: ctx.sessionId,
    toolName: call.name,
    targetPath: targetPathForKey,
    argsJson: call.argsJson,
    priorSha256: priorAnchor
  })
  const callKey = computeExecutionCallKey({
    action: decision.action,
    toolIdentity: mcpMeta
      ? ['mcp', mcpMeta.serverDigest, mcpMeta.serverName, mcpMeta.rawToolName]
      : ['tool', call.name],
    targetPath: targetPathForKey,
    argsCanonical: canonicalCallArgs({
      toolName: call.name,
      parsedArgs,
      fallbackArgsJson: call.argsJson,
      launchDirectory: ctx.launchDirectory
    }),
    priorSha256: priorAnchor
  })

  const webFields = extractWebAccessProposalFields(call.name, parsedArgs)
  const browserProposalFields = {
    ...(browserFields.url ? { url: browserFields.url } : {}),
    ...(browserFields.domain ? { domain: browserFields.domain } : {})
  }
  const a2aProposalFields = precheckedA2a
    ? {
        peerId: precheckedA2a.peerId,
        peerName: precheckedA2a.peerName,
        domain: precheckedA2a.endpointHost,
        ...(precheckedA2a.skillId ? { skillId: precheckedA2a.skillId } : {})
      }
    : {}
  const vaultFields = isPelagoDirectVaultProxyToolName(call.name)
    ? {
        ...extractVaultProxyProposalFields(call.name, parsedArgs),
        ...(precheckedVault
          ? {
              vaultEntryId: precheckedVault.entryId,
              vaultEntryLabel: precheckedVault.entryLabel,
              httpMethod: precheckedVault.method,
              domain: precheckedVault.host,
              // Offered together with the matter: never in the mode in which the owner approves everything.
              ...(matterScope?.kind === 'service' && precheckedVault.standing
                ? {
                    vaultCall: {
                      entryId: precheckedVault.entryId,
                      entryUpdatedAt: precheckedVault.entryUpdatedAt,
                      call: precheckedVault.standing.call
                    }
                  }
                : {})
            }
          : {})
      }
    : {}
  const enrichedArgsPreview =
    precheckedA2a && decision.action === 'exec.a2a_invoke'
      ? `peer: ${precheckedA2a.peerName} (${precheckedA2a.peerId})${precheckedA2a.endpointHost ? ` @ ${precheckedA2a.endpointHost}` : ''}\n${decision.preview}`
      : decision.preview
  const waitNotice = precheckedA2a
    ? `Waiting for Founder approval before delegating to external A2A peer "${precheckedA2a.peerName}"${precheckedA2a.skillId ? ` (${precheckedA2a.skillId})` : ''}. Check Home Briefing, Org Governance, or IM.`
    : `Waiting for Founder approval (${decision.action}): ${decision.summary}.`

  return {
    waitNotice,
    request: {
      sessionId: ctx.sessionId,
      botId: actorBotId,
      action: decision.action,
      toolName: call.name,
      targetId:
        resolvedFile?.displayPath ??
        (precheckedVault
          ? `${precheckedVault.entryLabel}@${precheckedVault.host}`
          : precheckedA2a
            ? `${precheckedA2a.peerName}${precheckedA2a.skillId ? `/${precheckedA2a.skillId}` : ''}`
            : decision.targetId),
      summary: precheckedVault
        ? `Proxy ${precheckedVault.method} ${precheckedVault.host} via ${precheckedVault.entryLabel}`
        : precheckedA2a
          ? `Delegate cross-team A2A task to ${precheckedA2a.peerName}${precheckedA2a.skillId ? ` (${precheckedA2a.skillId})` : ''}`
          : decision.summary,
      impactSummary:
        preApprovalSnap?.snapshotOmittedReason === 'exceeds_max_bytes'
          ? 'This file is too large to back up; changing it cannot be undone.'
          : decision.impactSummary,
      irreversible: decision.irreversible || preApprovalSnap?.irreversible === true,
      ...(resolvedFile
        ? { targetPath: resolvedFile.absPath, displayPath: resolvedFile.displayPath }
        : {}),
      ...(call.name === 'run_shell'
        ? {
            command: readDirectArgStr(parsedArgs, 'command'),
            cwd: readDirectArgStr(parsedArgs, 'cwd') || undefined,
            purpose: readDirectArgStr(parsedArgs, 'purpose') || undefined
          }
        : {}),
      ...(mcpMeta
        ? {
            mcpServer: sanitizeMcpSingleLineLabel(mcpMeta.serverName, 64) || 'mcp',
            mcpTool: mcpMeta.displayToolName
          }
        : {}),
      ...webFields,
      ...browserProposalFields,
      ...a2aProposalFields,
      ...vaultFields,
      ...(server ? serverProposalFields(server) : {}),
      argsPreview: enrichedArgsPreview,
      ...(diffPreview ? { diffPreview } : {}),
      fingerprint,
      callKey,
      priorSha256: preApprovalSnap?.sha256 ?? null,
      governancePolicy,
      matterScope,
      ...(standingOffer ? { standingOffer } : {}),
      ...(ctx.turnId ? { turnId: ctx.turnId } : {}),
      extraSecrets: ctx.secrets,
      signal: ctx.signal
    }
  }
}

/** The chat's line while a manager is asked; the app reads it back in the user's language. */
export function managerWaitNotice(
  managerName: string,
  decision: { action: string; summary: string }
): string {
  const name = managerName.replace(/["\r\n]+/g, ' ').trim()
  return `Waiting for manager "${name}" to approve (${decision.action}): ${decision.summary}.`
}

/** Appended outcome line paired with an earlier wait notice by proposalId (older clients read it directly). */
export function approvalDecisionNotice(input: {
  approved: boolean
  managerName?: string | null
  action: string
  summary: string
  a2aPeer?: { peerName: string; skillId?: string | null } | null
}): string {
  const verb = input.approved ? 'Approved' : 'Rejected'
  const cleanName = input.managerName?.replace(/["\r\n]+/g, ' ').trim()
  const by = cleanName ? ` by "${cleanName}"` : ''
  if (input.a2aPeer) {
    const skill = input.a2aPeer.skillId ? ` (${input.a2aPeer.skillId})` : ''
    return `${verb}${by} delegating to external A2A peer "${input.a2aPeer.peerName}"${skill}.`
  }
  return `${verb}${by} (${input.action}): ${input.summary}.`
}

/** Requests approval and appends linked waiting/outcome chat notices when not aborted. */
export async function requestExecutionApprovalWithNotices(input: {
  bridge: ExecutionGovernanceBridge
  ctx: Pick<DirectToolDispatchContext, 'emitApprovalWaitNotice' | 'signal'>
  decision: { action: string; summary: string }
  waitNotice: string
  request: Parameters<ExecutionGovernanceBridge['requestApproval']>[0]
  precheckedA2a: PelagoDirectA2aPrecheckSuccess | null
}): Promise<Awaited<ReturnType<ExecutionGovernanceBridge['requestApproval']>>> {
  const purpose =
    input.request.purpose !== undefined
      ? normalizePelagoApprovalNoticePurpose(
          scrubDirectToolText(input.request.purpose, input.request.extraSecrets ?? [])
        )
      : undefined
  let askedProposalId: string | null = null
  const approval = await input.bridge.requestApproval({
    ...input.request,
    onAsked: (manager, proposalId, options) => {
      askedProposalId = proposalId ?? null
      if (options?.silent) {
        return
      }
      input.ctx.emitApprovalWaitNotice?.(
        manager ? managerWaitNotice(manager, input.decision) : input.waitNotice,
        proposalId ? { proposalId, state: 'waiting', ...(purpose ? { purpose } : {}) } : undefined
      )
    }
  })
  if (!approval.interrupted && !input.ctx.signal.aborted && askedProposalId) {
    const deciderName = approval.managerName?.trim() || undefined
    input.ctx.emitApprovalWaitNotice?.(
      approvalDecisionNotice({
        approved: approval.approved,
        managerName: deciderName,
        action: input.decision.action,
        summary: input.decision.summary,
        a2aPeer: input.precheckedA2a
          ? { peerName: input.precheckedA2a.peerName, skillId: input.precheckedA2a.skillId }
          : null
      }),
      {
        proposalId: askedProposalId,
        state: approval.approved ? 'approved' : 'rejected',
        ...(deciderName ? { deciderName } : {}),
        ...(purpose ? { purpose } : {})
      }
    )
  }
  return approval
}

/** What the employee reads when a request was rejected. */
export function refusalWords(answer: {
  proposalId?: string
  managerName?: string | null
  note?: string | null
}): string {
  const who = answer.managerName ? `Your manager ${answer.managerName}` : 'The owner'
  const id = answer.proposalId ? ` (${answer.proposalId})` : ''
  return `${who} rejected this request${id}${answer.note ? `: ${answer.note}` : ''}.`
}
