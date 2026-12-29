// Answers what an employee on another engine asks before it acts. The rules decide; where they say "ask", the
// request becomes the same sheet Pelago Direct makes: one for a matter, first to the manager where one may
// answer, in every place where sheets are shown. The engine waits meanwhile.
import { randomUUID } from 'node:crypto'
import { noteEngineToolCall, noteServerNotStarted } from '../bots/pelago-company-tools/pelago-company-tool-watch'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import { extractBrowserActionProposalFields } from '../pelago-direct/pelago-direct-browser-governance'
import {
  buildShellGovernanceProposal,
  type ExecutionGovernanceDecision
} from '../pelago-direct/pelago-direct-governance-policy'
import type { PelagoDirectMcpToolMeta } from '../pelago-direct/pelago-direct-mcp-schema'
import { PAUSED_EMPLOYEE_TOOL_REASON } from '../pelago-direct/pelago-direct-paused-employee'
import {
  resolveAuthorizedSharedDeliverableFlags,
  type DirectToolDispatchContext
} from '../pelago-direct/pelago-direct-tool-dispatch-helpers'
import { evaluateExecutionGovernanceGate } from '../pelago-direct/pelago-direct-tool-exec-gate'
import {
  buildExecutionApprovalRequest,
  refusalWords,
  requestExecutionApprovalWithNotices
} from '../pelago-direct/pelago-direct-tool-exec-proposal'
import { isOneRepeatTooMany, REPEAT_REFUSAL } from '../pelago-direct/pelago-direct-repeat-guard'
import { noteSessionTurn } from '../pelago-direct/pelago-direct-turn-external-reads'
import {
  employeeApprovalRefusal,
  employeeGateRefusal,
  partsOf,
  type EmployeeActionAnswer,
  type EmployeeActionContextInput,
  type EmployeeActionDesk,
  type EmployeeActionRequest,
  type EmployeeActionResult
} from './employee-action'
import { createEmployeeExternalReadTracker } from './employee-action-external-reads'
import { checkVerdictPlaces } from './employee-action-places'
import { createEmployeeActionRecord, type RecordedCall } from './employee-action-record'
import {
  type EmployeeActionVerdict,
  type EmployeeToolCall,
  judgeEmployeeAction
} from './employee-action-rules'
import { wasGivenBefore, withApprovalMeta, withInstalledTools } from './employee-standing-yes'
import type { EmployeeSession } from './employee-tool-context'

export type EmployeeActionDeskPorts = {
  employeeOf: (sessionId: string) => EmployeeSession | null
  actsForOwner: (sessionId: string, turnId: string | null) => Promise<boolean>
  context: (employee: EmployeeSession, input: EmployeeActionContextInput) => Promise<DirectToolDispatchContext>
  /** The tool as it is installed for the employee right now; null when it is not found or does not answer. */
  installedTool: (
    employee: EmployeeSession,
    name: { server: string; tool: string }
  ) => Promise<PelagoDirectMcpToolMeta | null>
  readScope?: EmployeeActionDesk['readScope']
}

const IN_CHAT: EmployeeActionAnswer = { kind: 'ask-in-chat' }
const ALLOW: EmployeeActionAnswer = { kind: 'allow' }
const refuse = (reason: string): EmployeeActionAnswer => ({ kind: 'refuse', reason })

type Proposal = Extract<ExecutionGovernanceDecision, { mode: 'governance_proposal' }>

const pending = (call: EmployeeToolCall) => ({
  callId: `employee-action:${randomUUID()}`,
  name: call.tool,
  argsJson: JSON.stringify(call.args)
})

/** A request the rules cannot judge, put to the owner in the words it came in. */
function asItCame(
  verdict: Extract<EmployeeActionVerdict, { answer: 'ask-as-is' }>,
  engine: string
): { call: EmployeeToolCall; decision: Proposal; server?: string } {
  if (verdict.command !== undefined && verdict.command !== '') {
    const call = { tool: 'run_shell', args: { command: verdict.command } }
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

export function createEmployeeActionDesk(ports: EmployeeActionDeskPorts): EmployeeActionDesk {
  const record = createEmployeeActionRecord(ports)
  const externalReads = createEmployeeExternalReadTracker(ports)

  /** Another engine calls some of the owner's tool servers by itself. */
  const noteToolUses = ({ sessionId, action, failed }: EmployeeActionResult): void => {
    const employee = ports.employeeOf(sessionId)
    for (const part of employee ? partsOf(action) : []) {
      if (employee && part.kind === 'tool' && !part.isMaybeOther) {
        void noteEngineToolCall({ botId: employee.bot.id, server: part.server, failed })
      }
    }
  }

  const askAsIs = async (
    verdict: Extract<EmployeeActionVerdict, { answer: 'ask-as-is' }>,
    request: EmployeeActionRequest,
    ctx: DirectToolDispatchContext,
    governancePolicy: PelagoGovernancePolicy
  ): Promise<EmployeeActionAnswer> => {
    const bridge = ctx.pelagoDirectCollab?.executionGovernance
    if (!bridge) {
      return IN_CHAT
    }
    const { call, decision, server } = asItCame(verdict, request.engine)
    const { waitNotice, request: sheet } = buildExecutionApprovalRequest({
      call: pending(call),
      parsedArgs: call.args,
      ctx,
      actorBotId: ctx.botId,
      decision,
      governancePolicy,
      mcpMeta: server
        ? {
            qualifiedName: call.tool,
            serverName: server,
            serverDigest: '',
            rawToolName: call.tool,
            displayToolName: call.tool,
            description: '',
            readOnlyHint: false,
            destructiveHint: true,
            irTool: { name: call.tool, description: '', inputSchema: { type: 'object' } }
          }
        : undefined,
      resolvedFile: null,
      preApprovalSnap: null,
      preGitCheck: null,
      precheckedVault: null,
      server: null,
      precheckedA2a: null,
      browserFields: extractBrowserActionProposalFields('run_shell', {}, ctx.sessionId),
      diffPreview: undefined,
      matterScope: null
    })
    const approval = await requestExecutionApprovalWithNotices({
      bridge,
      ctx,
      decision,
      waitNotice,
      request: sheet,
      precheckedA2a: null
    })
    if (approval.interrupted || !approval.approved) {
      return employeeApprovalRefusal(refusalWords(approval), approval, request.signal.aborted)
    }
    await record.expect(request, ctx, [{ ...call, approvedProposalId: approval.proposalId }])
    externalReads.onAllowed(request)
    return ALLOW
  }

  const askEach = async (
    calls: readonly EmployeeToolCall[],
    ctx: DirectToolDispatchContext
  ): Promise<RecordedCall[] | EmployeeActionAnswer> => {
    const done: RecordedCall[] = []
    for (const call of calls) {
      const withTool = call.mcpMeta
        ? { ...ctx, mcpToolMeta: new Map([[call.tool, call.mcpMeta]]) }
        : ctx
      const shared = await resolveAuthorizedSharedDeliverableFlags(call.tool, call.args, withTool)
      const gate = await evaluateExecutionGovernanceGate(
        pending(call),
        call.args,
        withTool,
        shared.isAuthorizedSharedDeliverableMutation
      )
      if (gate.kind === 'deny' || gate.kind === 'interrupted') {
        return employeeGateRefusal(gate)
      }
      done.push(
        gate.kind === 'approved'
          ? withApprovalMeta(call, {
              proposalId: gate.approvedProposalId,
              workflowApproval: gate.workflowApproval,
              standingPermission: gate.standingPermission
            })
          : call
      )
    }
    return done
  }

  const answer = async (request: EmployeeActionRequest): Promise<EmployeeActionAnswer> => {
    noteSessionTurn(request.sessionId, request.turnId)
    const employee = ports.employeeOf(request.sessionId)
    // Full access never asks, and a turn for somebody else keeps the question it has today.
    if (
      !employee ||
      request.permission === 'full-access' ||
      !(await ports.actsForOwner(request.sessionId, request.turnId))
    ) {
      return IN_CHAT
    }
    if (employee.bot.paused) {
      return refuse(PAUSED_EMPLOYEE_TOOL_REASON)
    }
    if (isRepeatOfTurn(request)) {
      return refuse(REPEAT_REFUSAL)
    }
    const ctx = await ports.context(employee, request)
    const governancePolicy =
      (await ctx.pelagoDirectCollab?.readGovernancePolicy().catch(() => null)) ?? 'approval'
    await externalReads.waitPending(request.sessionId, request.signal)
    if (request.signal.aborted) {
      return { kind: 'refuse', reason: 'The request ended before it was answered.', interrupted: true }
    }
    const action = await withInstalledTools(request.action, (name) =>
      ports.installedTool(employee, name).catch(() => null)
    )
    externalReads.rememberResolved(request, action)
    const verdicts = judgeEmployeeAction(action, {
      ...ctx,
      governancePolicy,
      isIsolatedStep: employee.isIsolatedStep,
      engine: request.engine,
      generation: request.generation
    })
    const refused = verdicts.find((verdict) => verdict.answer === 'refuse')
    if (refused?.answer === 'refuse') {
      return refuse(refused.reason)
    }
    const answers = new Set(verdicts.map((verdict) => verdict.answer))
    const asIs = verdicts.find((verdict) => verdict.answer === 'ask-as-is')
    const places = await checkVerdictPlaces(verdicts, ctx)
    if (!places.ok && places.refusal) {
      return refuse(places.refusal)
    }
    const isMixed = answers.has('ask') && answers.has('ask-in-chat')
    if (asIs?.answer === 'ask-as-is' || !places.ok || isMixed) {
      return askAsIs(
        asIs?.answer === 'ask-as-is' ? asIs : describe(request.action),
        request,
        ctx,
        governancePolicy
      )
    }
    const calls = verdicts.flatMap((verdict) =>
      'call' in verdict && verdict.call ? [verdict.call] : []
    )
    if (answers.has('ask-in-chat')) {
      const prior =
        calls.length === 1 ? await wasGivenBefore(calls[0]!, ctx, governancePolicy) : null
      const recorded: RecordedCall[] = prior ? [withApprovalMeta(calls[0]!, prior)] : calls
      await record.expect(request, ctx, recorded, { askedInChat: !prior })
      if (prior) {
        externalReads.onAllowed(request)
      }
      return prior ? ALLOW : IN_CHAT
    }
    const asked = verdicts.flatMap((verdict) => (verdict.answer === 'ask' ? [verdict.call] : []))
    if (asked.length === 0) {
      await record.expect(request, ctx, calls)
      externalReads.onAllowed(request)
      return ALLOW
    }
    const approved = await askEach(asked, ctx)
    if (!Array.isArray(approved)) {
      return approved as EmployeeActionAnswer
    }
    const others = calls.filter((call) => !asked.includes(call))
    await record.expect(request, ctx, [...approved, ...others])
    externalReads.onAllowed(request)
    return ALLOW
  }

  return {
    covers: (sessionId) => ports.employeeOf(sessionId) !== null,
    answer,
    toolServerFailed: (server) => void noteServerNotStarted(server),
    ended: (result) => {
      externalReads.onEnded(result)
      noteToolUses(result)
      record.ended(result)
    },
    ...(ports.readScope ? { readScope: ports.readScope } : {})
  }
}

/** The same count Pelago Direct keeps of its own tools. */
function isRepeatOfTurn({ sessionId, action }: EmployeeActionRequest): boolean {
  switch (action.kind) {
    case 'command':
      return isOneRepeatTooMany(sessionId, 'run_shell', { command: action.command, cwd: action.cwd })
    case 'read':
      return isOneRepeatTooMany(sessionId, 'read_file', { paths: action.paths })
    case 'fetch':
      return isOneRepeatTooMany(sessionId, 'web_fetch', { url: action.url })
    case 'search':
      return isOneRepeatTooMany(sessionId, 'web_search', { query: action.query })
    default:
      return isOneRepeatTooMany(sessionId, action.kind, {})
  }
}

/** A request the rules would allow, but whose file is not where its name says. */
function describe(
  action: EmployeeActionRequest['action']
): Extract<EmployeeActionVerdict, { answer: 'ask-as-is' }> {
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
    ...(action.kind === 'command' ? { command: action.command } : {})
  }
}
