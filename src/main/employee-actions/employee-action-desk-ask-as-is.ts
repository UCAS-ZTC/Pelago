// Fallback "ask as is" proposal builders and external-read grant inference for non-Direct engines.
import { resolve } from 'node:path'
import type { PelagoApprovalBoundary, PelagoBoundaryActionKind } from '../../shared/ztc-bots/pelago-approval-boundary'
import type { PelagoExternalReadGrant } from '../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import {
  inferExternalReadGrantForReadPaths,
  inferExternalReadGrantForShellCommand
} from '../bots/owner-named-places/external-read-grant-infer'
import { extractBrowserActionProposalFields } from '../pelago-direct/pelago-direct-browser-governance'
import {
  buildShellGovernanceProposal,
  type ExecutionGovernanceDecision
} from '../pelago-direct/pelago-direct-governance-policy'
import type { PelagoDirectMcpToolMeta } from '../pelago-direct/pelago-direct-mcp-schema'
import type { DirectToolDispatchContext } from '../pelago-direct/pelago-direct-tool-dispatch-helpers'
import { isRealPathInsideWritableFoldersSync } from '../pelago-direct/pelago-direct-git-push-dir'
import { pageServerVerdict } from '../pelago-direct/pelago-direct-page-server-verdict'
import { classifyShellMatter } from '../pelago-direct/pelago-direct-unclear-command'
import { buildExecutionApprovalRequest } from '../pelago-direct/pelago-direct-tool-exec-proposal'
import { inspectScriptsForSheet } from '../pelago-direct/pelago-direct-script-sheet'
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

export async function buildAskAsIsApprovalSheet(input: {
  verdict: AskAsIsVerdict
  request: EmployeeActionRequest
  ctx: DirectToolDispatchContext
  governancePolicy: PelagoGovernancePolicy
  pendingCall: (call: EmployeeToolCall) => { callId: string; name: string; argsJson: string }
}) {
  const { verdict, request, ctx, governancePolicy, pendingCall } = input
  const { call, decision, server } = buildAskAsIsProposal(verdict, request.engine)
  const externalReadGrant = await resolveAskAsIsExternalReadGrant(verdict, request, ctx)
  const built = buildExecutionApprovalRequest({
    call: pendingCall(call),
    parsedArgs: call.args,
    ctx,
    actorBotId: ctx.botId,
    decision,
    governancePolicy,
    mcpMeta: askAsIsFallbackMcpMeta(server, call.tool),
    resolvedFile: null,
    preApprovalSnap: null,
    preGitCheck: null,
    precheckedVault: null,
    server: null,
    precheckedA2a: null,
    browserFields: extractBrowserActionProposalFields('run_shell', {}, ctx.sessionId),
    diffPreview: undefined,
    matterScope: null,
    externalReadGrant,
    ...(externalReadGrant
      ? asked('outside_folder', 'outside_folder_read', externalReadGrant.path)
      : verdict.isTool && verdict.label.trim()
        ? asked('outside_tool', 'outside_tool', `${request.engine}: ${call.tool}`)
        : (askedByName(verdict.command, request, ctx, governancePolicy) ?? asked('unclear', 'unclear')))
  })
  return { call, decision, waitNotice: built.waitNotice, sheet: built.request }
}

/** A plain command nobody can judge is asked about by its name here too; anything else is handed back. */
function askedByName(
  command: string | undefined,
  { action }: EmployeeActionRequest,
  scope: DirectToolDispatchContext,
  governancePolicy: PelagoGovernancePolicy
): ReturnType<typeof asked> | null {
  const cwd = action.kind === 'command' ? action.cwd : undefined
  const folder = resolve(scope.launchDirectory ?? '', cwd ?? '.')
  // Run from another folder, the same words mean other files. A page that others could open names its own.
  const isPage = command !== undefined && pageServerVerdict(command, cwd, scope)?.kind === 'ask'
  if (!command || (!isPage && !isRealPathInsideWritableFoldersSync(folder, { launchDirectory: scope.launchDirectory }).ok)) {
    return null
  }
  const { boundary, boundaryDetail, boundaryTarget } = classifyShellMatter({
    command,
    cwd,
    scope,
    governancePolicy,
    inspectCommandScripts: inspectScriptsForSheet
  })
  return boundary && boundaryDetail && boundaryTarget && !/^(?:unclear|secret)$/.test(boundary)
    ? asked(boundary, boundaryDetail.actionKind, boundaryTarget)
    : null
}

const asked = (boundary: PelagoApprovalBoundary, actionKind: PelagoBoundaryActionKind, target?: string) => ({
  boundary,
  ...(target ? { boundaryTarget: target } : {}),
  boundaryDetail: { actionKind, ...(target ? { target } : {}) }
})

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
