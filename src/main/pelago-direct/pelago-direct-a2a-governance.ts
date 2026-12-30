// Company Governance Mode (A/B/C) classification, TOCTOU verification, and audit logging for `a2a_delegate`.
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { OwnerSaidSoApproval } from '../bots/pelago-org/pelago-owner-said-so'
import type { PelagoDirectExecutionGovernanceBridge } from './pelago-direct-exec-governance-helpers'
import type { ExecutionGovernanceDecision } from './pelago-direct-governance-policy'
import type { PelagoDirectA2aPrecheckSuccess } from './pelago-direct-collab-a2a-ops'
import type { PelagoDirectCollabServices } from './pelago-direct-collab-types'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import { containsOutboundSecret } from './pelago-direct-web-url-guard'

function readStr(args: Record<string, unknown>, key: string): string {
  const v = args[key]
  return typeof v === 'string' ? v.trim() : ''
}

function parseOptionalContext(raw: unknown): Record<string, unknown> | undefined {
  if (raw === undefined || raw === null || raw === '') {
    return undefined
  }
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>
  }
  if (typeof raw === 'string') {
    const parsed: unknown = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  }
  throw new Error('Argument "context_json" must be a JSON object or JSON object string.')
}

/** Classifies `a2a_delegate` against Company Governance Mode A/B/C and Gate 0. */
export function classifyA2aDelegateGovernanceGate(input: {
  toolName: string
  args: Record<string, unknown>
  governancePolicy: PelagoGovernancePolicy
  actsForOwner: boolean
  allowAutonomousA2a?: boolean
}): ExecutionGovernanceDecision | null {
  if (input.toolName !== 'a2a_delegate') {
    return null
  }
  if (!input.actsForOwner) {
    return {
      mode: 'deny',
      reason:
        'Cross-team A2A tool "a2a_delegate" is blocked on external/untrusted triggers (requires verified owner provenance).'
    }
  }
  // Mode B (autonomous): fail-closed — ONLY explicitly authorized leadership/delegated bots (`allowAutonomousA2a === true`)
  // dispatch autonomously; ordinary member bots and unspecified callers still escalate to Founder approval.
  if (input.governancePolicy === 'autonomous' && input.allowAutonomousA2a === true) {
    return { mode: 'pass' }
  }
  // Mode A (balanced) & Mode C (approval): require explicit Founder approval before sending outbound data to an external team.
  const peerId = readStr(input.args, 'peer_id') || '(peer)'
  const skillId = readStr(input.args, 'skill_id')
  const rawPrompt = readStr(input.args, 'prompt')
  const rawContext =
    typeof input.args.context_json === 'string'
      ? input.args.context_json.trim()
      : input.args.context_json && typeof input.args.context_json === 'object'
        ? JSON.stringify(input.args.context_json)
        : ''
  const contextLine = rawContext
    ? `context_json (${Buffer.byteLength(rawContext, 'utf8')} bytes): ${rawContext}`
    : ''
  return {
    mode: 'governance_proposal',
    action: 'exec.a2a_invoke',
    targetId: skillId ? `${peerId}/${skillId}`.slice(0, 140) : peerId.slice(0, 140),
    summary: skillId
      ? `Delegate cross-team A2A task to ${peerId} (${skillId})`
      : `Delegate cross-team A2A task to ${peerId}`,
    irreversible: true,
    impactSummary:
      'Cross-team A2A delegations send scrubbed task requests to an external partner team and cannot be automatically rolled back once dispatched.',
    preview: [
      `peer_id: ${peerId}`,
      ...(skillId ? [`skill_id: ${skillId}`] : []),
      ...(rawPrompt ? [`prompt: ${rawPrompt}`] : []),
      ...(contextLine ? [contextLine] : [])
    ].join('\n')
  }
}

/** Prechecks `a2a_delegate` before proposal creation and verifies no peer URL/config drift after Founder approval. */
export async function runA2aDelegatePrecheck(args: {
  collab: PelagoDirectCollabServices
  sessionId: string
  parsedArgs: Record<string, unknown>
  secrets: readonly string[]
  skipRateLimitCheck?: boolean
}): Promise<{ ok: true; pre: PelagoDirectA2aPrecheckSuccess } | { ok: false; reason: string }> {
  if (!args.collab.precheckA2aDelegate) {
    return { ok: false, reason: 'Cross-team A2A service is unavailable in this session.' }
  }
  let context: Record<string, unknown> | undefined
  try {
    context = parseOptionalContext(args.parsedArgs.context_json)
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : 'Invalid context_json.' }
  }
  const res = await args.collab.precheckA2aDelegate({
    sessionId: args.sessionId,
    peerId: readStr(args.parsedArgs, 'peer_id'),
    skillId: readStr(args.parsedArgs, 'skill_id') || undefined,
    prompt: readStr(args.parsedArgs, 'prompt'),
    context,
    vaultSecrets: args.secrets,
    skipRateLimitCheck: args.skipRateLimitCheck
  })
  return res.ok ? { ok: true, pre: res } : { ok: false, reason: res.reason }
}

export type PelagoA2aAuditMeta = {
  peerName?: string
  endpointHost?: string
  remoteTaskId?: string
  state?: string
  promptPreview?: string
}

/** Records irreversible governance audit entry for `a2a_delegate`. */
export async function recordA2aDelegatePostAudit(input: {
  bridge: PelagoDirectExecutionGovernanceBridge
  sessionId: string
  botId?: string
  toolName: string
  args: Record<string, unknown>
  approvedProposalId?: string
  ownerSaidSo?: OwnerSaidSoApproval
  secrets: readonly string[]
  a2aMeta?: PelagoA2aAuditMeta
  outcome: { isError: boolean; interrupted?: boolean }
}): Promise<boolean> {
  if (input.toolName !== 'a2a_delegate') {
    return false
  }
  const peerId = readStr(input.args, 'peer_id') || 'peer'
  const peerLabel = input.a2aMeta?.peerName?.trim() || peerId
  const skillId = readStr(input.args, 'skill_id') || undefined
  const rawPrompt = input.a2aMeta?.promptPreview || readStr(input.args, 'prompt')
  const promptPreview = !rawPrompt
    ? ''
    : containsOutboundSecret(rawPrompt, input.secrets)
      ? '[redacted: blocked outbound secret]'
      : scrubDirectToolText(rawPrompt, input.secrets).slice(0, 240)
  const failed = input.outcome.isError || (input.a2aMeta?.state && input.a2aMeta.state !== 'completed')
  const verb = input.outcome.interrupted
    ? 'Interrupted cross-team A2A request to'
    : failed
      ? 'Cross-team A2A request failed for'
      : 'Delegated cross-team A2A request to'
  await input.bridge.recordIrreversibleAudit({
    sessionId: input.sessionId,
    botId: input.botId,
    action: 'exec.a2a_invoke',
    targetId: skillId ? `${peerLabel}/${skillId}`.slice(0, 140) : peerLabel.slice(0, 140),
    summary: skillId ? `${verb} ${peerLabel} (${skillId})` : `${verb} ${peerLabel}`,
    details: {
      tool: 'a2a_delegate',
      peerId,
      ...(input.a2aMeta?.peerName ? { peerName: input.a2aMeta.peerName } : {}),
      ...(input.a2aMeta?.endpointHost ? { endpointHost: input.a2aMeta.endpointHost } : {}),
      ...(input.a2aMeta?.remoteTaskId ? { remoteTaskId: input.a2aMeta.remoteTaskId } : {}),
      ...(input.a2aMeta?.state ? { state: input.a2aMeta.state } : {}),
      ...(skillId ? { skillId } : {}),
      ...(promptPreview ? { promptPreview } : {}),
      isError: Boolean(failed),
      ...(input.outcome.interrupted ? { interrupted: true } : {})
    },
    approvedProposalId: input.approvedProposalId,
    ownerSaidSo: input.ownerSaidSo,
    extraSecrets: input.secrets
  })
  return true
}
