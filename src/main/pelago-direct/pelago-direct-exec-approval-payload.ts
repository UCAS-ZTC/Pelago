// Scrubbed payload builder for execution approval sheets (including host-inferred boundary metadata).
import type { PelagoApprovalBoundaryDetail } from '../../shared/ztc-bots/pelago-approval-boundary'
import type { PelagoExecProposalPayload } from '../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoStandingOffer } from '../../shared/ztc-bots/pelago-standing-permission'
import { boundWithTruncationMarker } from './pelago-direct-exec-governance-helpers'
import type { ExecutionApprovalRequestInput } from './pelago-direct-exec-approval-request'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'

function scrubBoundaryDetail(
  detail: PelagoApprovalBoundaryDetail,
  scrubLine: (s: string, maxLen: number) => string
): PelagoApprovalBoundaryDetail {
  return {
    actionKind: detail.actionKind,
    ...(detail.target ? { target: scrubLine(detail.target, 200) } : {}),
    ...(detail.branch ? { branch: scrubLine(detail.branch, 120) } : {}),
    ...(detail.fileCount !== undefined ? { fileCount: detail.fileCount } : {}),
    ...(detail.detail ? { detail: scrubLine(detail.detail, 200) } : {})
  }
}

export function buildScrubbedExecProposalPayload(args: {
  input: ExecutionApprovalRequestInput
  mainSessionId: string
  secrets: readonly string[]
  hasMatter: boolean
  offer?: PelagoStandingOffer
  scheduledTask: string | null
  largerTaskTitle?: string
  matterTitle?: string | null
}): PelagoExecProposalPayload {
  const { input, mainSessionId, secrets, hasMatter, offer, scheduledTask, largerTaskTitle, matterTitle } = args
  const scrubLine = (s: string, maxLen: number) => scrubDirectToolText(s, secrets).slice(0, maxLen)
  const scrubBounded = (s: string, maxLen: number) =>
    boundWithTruncationMarker(scrubDirectToolText(s, secrets), maxLen)
  return {
    kind: 'exec_approval',
    action: input.action,
    toolName: input.toolName,
    sessionId: input.sessionId,
    ...(mainSessionId === input.sessionId ? {} : { mainSessionId }),
    ...(input.targetPath ? { targetPath: scrubLine(input.targetPath, 500) } : {}),
    ...(input.displayPath ? { displayPath: scrubLine(input.displayPath, 260) } : {}),
    ...(input.command ? { command: scrubBounded(input.command, 16_000) } : {}),
    ...(input.cwd ? { cwd: scrubLine(input.cwd, 260) } : {}),
    ...(input.purpose ? { purpose: scrubLine(input.purpose.replace(/\s+/g, ' ').trim(), 240) } : {}),
    ...(input.mcpServer ? { mcpServer: scrubLine(input.mcpServer, 80) } : {}),
    ...(input.mcpTool ? { mcpTool: scrubLine(input.mcpTool, 120) } : {}),
    ...(input.url ? { url: scrubLine(input.url, 500) } : {}),
    ...(input.query ? { query: scrubLine(input.query, 300) } : {}),
    ...(input.domain ? { domain: scrubLine(input.domain, 160) } : {}),
    ...(input.vaultEntryId ? { vaultEntryId: scrubLine(input.vaultEntryId, 80) } : {}),
    ...(input.vaultEntryLabel ? { vaultEntryLabel: scrubLine(input.vaultEntryLabel, 120) } : {}),
    ...(input.httpMethod ? { httpMethod: scrubLine(input.httpMethod, 16) } : {}),
    ...(input.vaultCall ? { standingCall: input.vaultCall.call } : {}),
    ...(input.peerId ? { peerId: scrubLine(input.peerId, 120) } : {}),
    ...(input.peerName ? { peerName: scrubLine(input.peerName, 120) } : {}),
    ...(input.skillId ? { skillId: scrubLine(input.skillId, 120) } : {}),
    argsPreview: scrubBounded(input.argsPreview, 1200),
    ...(input.diffPreview
      ? { diffPreview: scrubBounded(input.diffPreview, input.action === 'exec.a2a_invoke' ? 16_000 : 2400) }
      : input.action === 'exec.a2a_invoke' && input.argsPreview.length > 1200
        ? { diffPreview: scrubBounded(input.argsPreview, 16_000) }
        : {}),
    irreversible: input.irreversible,
    impactSummary: scrubLine(input.impactSummary, 400),
    fingerprint: input.fingerprint,
    ...(input.priorSha256 !== undefined ? { priorSha256: input.priorSha256 } : {}),
    governancePolicy: input.governancePolicy,
    ...(input.matterScope && hasMatter ? { matterScope: input.matterScope.kind } : {}),
    ...(offer ? { offer } : {}),
    ...(scheduledTask ? { scheduledTask: scrubLine(scheduledTask, 160) } : {}),
    ...(hasMatter && largerTaskTitle ? { matterTaskTitle: scrubLine(largerTaskTitle, 160) } : {}),
    ...(input.externalReadGrant ? { externalReadGrant: input.externalReadGrant } : {}),
    ...(input.externalWriteGrant ? { externalWriteGrant: input.externalWriteGrant } : {}),
    ...(input.boundary ? { boundary: input.boundary } : {}),
    ...(input.boundaryTarget ? { boundaryTarget: scrubLine(input.boundaryTarget, 200) } : {}),
    ...(input.boundaryDetail ? { boundaryDetail: scrubBoundaryDetail(input.boundaryDetail, scrubLine) } : {}),
    ...(matterTitle ? { matterTitle: scrubLine(matterTitle, 160) } : {})
  }
}
