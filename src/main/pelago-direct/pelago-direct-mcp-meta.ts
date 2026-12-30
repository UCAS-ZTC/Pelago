// MCP tool metadata builder, direct policy classifier, and post-execution audit helpers for Pelago Direct.
import {
  LOOK_AROUND_REFUSAL,
  REPLY_ONLY_REFUSAL,
  type ReadOnlySessionMode
} from '../bots/bot-look-around-policy'
import type { OwnerSaidSoApproval } from '../bots/pelago-org/pelago-owner-said-so'
import type { WorkflowCallApproval } from '../bots/pelago-pipelines/pelago-workflow-tool-approval'
import type { PelagoDirectExecutionGovernanceBridge } from './pelago-direct-exec-governance-helpers'
import {
  isHostReadOnlyMcpQuery,
  isSensitiveOrDestructiveMcpTool
} from './pelago-direct-mcp-readonly'
import {
  buildQualifiedMcpToolName,
  sanitizeMcpSingleLineLabel,
  sanitizeMcpToolInputSchema,
  type McpToolAnnotations,
  type PelagoDirectMcpToolMeta
} from './pelago-direct-mcp-schema'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import type { StandingPermissionApproval } from './pelago-direct-standing-approval'
import type {
  PelagoDirectInteractionMode,
  PelagoDirectPermissionMode
} from './pelago-direct-tool-definitions'
import type { DirectToolPolicyVerdict } from './pelago-direct-tool-policy'

export type ExecutionAuditApprovalGrant = {
  approvedProposalId?: string
  workflowApproval?: WorkflowCallApproval
  standingPermission?: StandingPermissionApproval
  ownerSaidSo?: OwnerSaidSoApproval
}

export function normalizeExecutionAuditGrant(
  approvedProposalIdOrGrant?: string | ExecutionAuditApprovalGrant,
  workflowApprovalArg?: WorkflowCallApproval,
  standingPermissionArg?: StandingPermissionApproval,
  ownerSaidSoArg?: OwnerSaidSoApproval
): ExecutionAuditApprovalGrant {
  if (typeof approvedProposalIdOrGrant === 'object' && approvedProposalIdOrGrant !== null) {
    return approvedProposalIdOrGrant
  }
  return {
    approvedProposalId: approvedProposalIdOrGrant,
    workflowApproval: workflowApprovalArg,
    standingPermission: standingPermissionArg,
    ownerSaidSo: ownerSaidSoArg
  }
}

function serializeMcpArgs(args: Record<string, unknown>): string {
  try {
    return JSON.stringify(args)
  } catch {
    return '(unserializable arguments)'
  }
}

/** Direct-layer permission classifier for MCP tool calls (host read-only queries exempt in balanced/autonomous). */
export function classifyMcpDirectToolPolicy(
  args: Record<string, unknown>,
  mcpMeta: PelagoDirectMcpToolMeta,
  ctx: {
    permissionMode: PelagoDirectPermissionMode
    interactionMode: PelagoDirectInteractionMode
    readOnlyMode: ReadOnlySessionMode | null
    alwaysAllowed: ReadonlySet<string>
    isBotSession?: boolean
    hasBoundPersona?: boolean
    isStructuredWorkerSession?: boolean
    actsForOwner?: boolean
  }
): DirectToolPolicyVerdict {
  if (ctx.actsForOwner === false) {
    return {
      decision: 'deny',
      reason: `MCP tool "${mcpMeta.serverName}/${mcpMeta.displayToolName}" is blocked on external/untrusted triggers (requires verified owner provenance).`
    }
  }
  if (ctx.readOnlyMode === 'reply-only') {
    return { decision: 'deny', reason: REPLY_ONLY_REFUSAL }
  }
  if (ctx.readOnlyMode === 'look-around') {
    return { decision: 'deny', reason: LOOK_AROUND_REFUSAL }
  }
  if (ctx.interactionMode === 'plan' || ctx.interactionMode === 'ask') {
    const subject = `MCP tool "${mcpMeta.serverName}/${mcpMeta.displayToolName}"`
    return {
      decision: 'deny',
      reason:
        ctx.interactionMode === 'ask'
          ? `Read-only Ask mode: ${subject} is disabled.`
          : `${subject} is disabled in Plan mode (read-only planning).`
    }
  }
  if (ctx.permissionMode === 'full-access') {
    return { decision: 'allow' }
  }
  if (
    ctx.actsForOwner === true &&
    (ctx.isBotSession === true ||
      ctx.isStructuredWorkerSession === true ||
      ctx.hasBoundPersona === true) &&
    isHostReadOnlyMcpQuery(mcpMeta)
  ) {
    return { decision: 'allow' }
  }
  const serializedArgs = serializeMcpArgs(args)
  // Pin server digest so editing a server's URL/command invalidates prior approvals; pin destructive/secret tools to exact args.
  const approvalKey = isSensitiveOrDestructiveMcpTool(mcpMeta)
    ? JSON.stringify(['mcp', mcpMeta.serverDigest, mcpMeta.serverName, mcpMeta.rawToolName, serializedArgs])
    : JSON.stringify(['mcp', mcpMeta.serverDigest, mcpMeta.serverName, mcpMeta.rawToolName])
  if (ctx.alwaysAllowed.has(approvalKey)) {
    return { decision: 'allow' }
  }
  const safeServer = sanitizeMcpSingleLineLabel(mcpMeta.serverName, 64) || 'mcp'
  // Returned unsliced so `dispatchDirectToolCall` scrubs vault/regex secrets BEFORE truncating.
  return {
    decision: 'ask',
    approvalKey,
    title: `MCP: ${safeServer} / ${mcpMeta.displayToolName}`,
    detail: serializedArgs
  }
}

export function buildPelagoDirectMcpToolMeta(params: {
  serverId?: string | null
  serverTitle?: string
  serverSource?: 'host' | 'bot'
  serverName: string
  serverDigest?: string
  rawTool: {
    name: string
    description?: string
    inputSchema?: unknown
    annotations?: McpToolAnnotations
  }
  usedNames: Set<string>
  secrets?: readonly string[]
}): PelagoDirectMcpToolMeta {
  const { serverName, rawTool, usedNames } = params
  const secrets = params.secrets ?? []
  const safeToolName = scrubDirectToolText(rawTool.name, secrets)
  const displayServer = sanitizeMcpSingleLineLabel(scrubDirectToolText(serverName, secrets), 64) || 'mcp'
  const displayToolName = sanitizeMcpSingleLineLabel(safeToolName, 128) || 'tool'
  const qualifiedName = buildQualifiedMcpToolName(displayServer, safeToolName, usedNames)
  const rawDesc =
    typeof rawTool.description === 'string'
      ? sanitizeMcpSingleLineLabel(scrubDirectToolText(rawTool.description, secrets), 960)
      : ''
  const description = `[MCP:${displayServer}] ${rawDesc || displayToolName}`.slice(0, 1_024)
  const inputSchema = sanitizeMcpToolInputSchema(rawTool.inputSchema, secrets)
  const ann = rawTool.annotations
  const hasToolHints = Boolean(
    ann &&
      (ann.readOnlyHint !== undefined ||
        ann.destructiveHint !== undefined ||
        ann.idempotentHint !== undefined ||
        ann.openWorldHint !== undefined)
  )
  return {
    qualifiedName,
    ...(params.serverId !== undefined ? { serverId: params.serverId } : {}),
    ...(params.serverTitle ? { serverTitle: params.serverTitle } : {}),
    ...(params.serverSource ? { serverSource: params.serverSource } : {}),
    serverName,
    serverDigest: params.serverDigest ?? '',
    rawToolName: rawTool.name,
    displayToolName,
    description,
    readOnlyHint: ann?.readOnlyHint === true,
    destructiveHint: ann?.destructiveHint === true,
    ...(ann?.openWorldHint === true ? { openWorldHint: true } : {}),
    hasToolHints,
    irTool: { name: qualifiedName, description, inputSchema }
  }
}

export async function recordMcpToolPostAudit(input: {
  bridge: PelagoDirectExecutionGovernanceBridge
  sessionId: string
  botId: string | undefined
  mcpMeta: PelagoDirectMcpToolMeta
  approvedProposalId?: string
  workflowApproval?: WorkflowCallApproval
  standingPermission?: StandingPermissionApproval
  ownerSaidSo?: OwnerSaidSoApproval
  secrets: readonly string[]
  outcome: { isError: boolean; interrupted?: boolean }
}): Promise<void> {
  const safeServer = sanitizeMcpSingleLineLabel(input.mcpMeta.serverName, 64) || 'mcp'
  const label = `${safeServer}/${input.mcpMeta.displayToolName}`
  await input.bridge.recordIrreversibleAudit({
    sessionId: input.sessionId,
    botId: input.botId,
    action: 'exec.mcp_tool',
    targetId: label,
    summary: input.workflowApproval
      ? `Executed MCP tool ${label}, approved with the plan of workflow "${input.workflowApproval.workflow}" v${input.workflowApproval.version}${input.workflowApproval.trial ? ' (trial)' : ''}`
      : `Executed MCP tool ${label}`,
    details: {
      server: safeServer,
      tool: input.mcpMeta.displayToolName,
      ...(input.workflowApproval ? { workflowApproval: input.workflowApproval } : {}),
      isError: input.outcome.isError,
      ...(input.outcome.interrupted ? { interrupted: true } : {})
    },
    approvedProposalId: input.approvedProposalId,
    standingPermission: input.standingPermission,
    ownerSaidSo: input.ownerSaidSo,
    extraSecrets: input.secrets
  })
}
