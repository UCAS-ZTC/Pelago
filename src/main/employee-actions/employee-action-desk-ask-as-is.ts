// Fallback "ask as is" proposal builders and external-read grant inference for non-Direct engines.
import type { PelagoExternalReadGrant } from '../../shared/ztc-bots/pelago-governance-contract'
import {
  inferExternalReadGrantForReadPaths,
  inferExternalReadGrantForShellCommand
} from '../bots/owner-named-places/external-read-grant-infer'
import {
  buildShellGovernanceProposal,
  type ExecutionGovernanceDecision
} from '../pelago-direct/pelago-direct-governance-policy'
import type { PelagoDirectMcpToolMeta } from '../pelago-direct/pelago-direct-mcp-schema'
import type { DirectToolDispatchContext } from '../pelago-direct/pelago-direct-tool-dispatch-helpers'
import type { EmployeeActionRequest } from './employee-action'
import type { EmployeeActionVerdict, EmployeeToolCall } from './employee-action-rules'

type Proposal = Extract<ExecutionGovernanceDecision, { mode: 'governance_proposal' }>
type AskAsIsVerdict = Extract<EmployeeActionVerdict, { answer: 'ask-as-is' }>

/** A request the rules cannot judge, put to the owner in the words it came in. */
export function buildAskAsIsProposal(
  verdict: AskAsIsVerdict,
  engine: string
): { call: EmployeeToolCall; decision: Proposal; server?: string } {
  if (verdict.command !== undefined && verdict.command !== '') {
    const call = {
      tool: 'run_shell',
      args: { command: verdict.command, ...(verdict.purpose ? { purpose: verdict.purpose } : {}) }
    }
    const decision = buildShellGovernanceProposal(verdict.command, false, { onOtherEngine: true })
    if (decision.mode === 'governance_proposal') {
      return { call, decision }
    }
  }
  const label = verdict.label.replace(/\s+/g, ' ').trim().slice(0, 160) || 'an action'
  return {
    call: { tool: label, args: verdict.detail ? { request: verdict.detail } : {} },
    server: engine,
    decision: {
      mode: 'governance_proposal',
      action: 'exec.mcp_tool',
      targetId: `${engine}: ${label}`.slice(0, 120),
      summary: `${engine}: ${label}`,
      irreversible: true,
      impactSummary:
        'Pelago cannot tell for certain what this request does, so it cannot undo it either.',
      preview: verdict.detail || label
    }
  }
}

/** A request the rules would allow, but whose file is not where its name says. */
export function describeAskAsIsAction(action: EmployeeActionRequest['action']): AskAsIsVerdict {
  const detail =
    action.kind === 'command'
      ? action.command
      : 'paths' in action
        ? action.paths.join('\n')
        : JSON.stringify(action)
  return {
    answer: 'ask-as-is',
    label: action.kind === 'command' ? action.command : `${action.kind} ${detail}`,
    detail,
    ...(action.kind === 'command'
      ? { command: action.command, ...(action.purpose ? { purpose: action.purpose } : {}) }
      : {})
  }
}

/** Infers a chat-scoped external read-only grant when an ask-as-is request is purely blocked by location. */
export async function resolveAskAsIsExternalReadGrant(
  verdict: AskAsIsVerdict,
  request: EmployeeActionRequest,
  ctx: DirectToolDispatchContext
): Promise<PelagoExternalReadGrant | null> {
  if (request.action.kind === 'read') {
    return inferExternalReadGrantForReadPaths(request.action.paths, ctx).catch(() => null)
  }
  if (verdict.command) {
    return inferExternalReadGrantForShellCommand(
      verdict.command,
      request.action.kind === 'command' ? request.action.cwd : undefined,
      ctx
    ).catch(() => null)
  }
  return null
}

/** Synthesizes fallback MCP metadata for an unclassified other-engine action sheet. */
export function askAsIsFallbackMcpMeta(server: string | undefined, toolName: string): PelagoDirectMcpToolMeta | undefined {
  if (!server) {
    return undefined
  }
  return {
    qualifiedName: toolName,
    serverName: server,
    serverDigest: '',
    rawToolName: toolName,
    displayToolName: toolName,
    description: '',
    readOnlyHint: false,
    destructiveHint: true,
    irTool: { name: toolName, description: '', inputSchema: { type: 'object' } }
  }
}
