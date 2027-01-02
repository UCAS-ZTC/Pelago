// Answers what an employee on another engine asks before it acts. The rules decide; where they say "ask", the
// request becomes the same sheet Pelago Direct makes: one for a matter, first to the manager where one may
// answer, in every place where sheets are shown. The engine waits meanwhile.
import { movedPlaceWordsOfAction } from '../data-places/old-paths-in-orders'
import { isActiveAutomationTrialSession } from '../automations/run-history/automation-run-result-registry'
import { noteEngineToolCall, noteServerNotStarted } from '../bots/pelago-company-tools/pelago-company-tool-watch'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { PelagoDirectMcpToolMeta } from '../pelago-direct/pelago-direct-mcp-schema'
import { PAUSED_EMPLOYEE_TOOL_REASON } from '../pelago-direct/pelago-direct-paused-employee'
import { isPelagoBotRunResultShellCommand } from '../pelago-direct/pelago-cli-host-command'
import { verifyOrdinaryWorkScriptPins } from '../pelago-direct/pelago-direct-ordinary-work'
import {
  resolveAuthorizedSharedDeliverableFlags,
  type DirectToolDispatchContext
} from '../pelago-direct/pelago-direct-tool-dispatch-helpers'
import { evaluateExecutionGovernanceGate } from '../pelago-direct/pelago-direct-tool-exec-gate'
import {
  refusalWords,
  requestExecutionApprovalWithNotices
} from '../pelago-direct/pelago-direct-tool-exec-proposal'
import { REPEAT_REFUSAL } from '../pelago-direct/pelago-direct-repeat-guard'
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
import {
  buildAskAsIsApprovalSheet,
  describeAskAsIsAction
} from './employee-action-desk-ask-as-is'
import { createEmployeeExternalReadTracker } from './employee-action-external-reads'
import {
  handleExternalEmployeeActions,
  pending,
  type ExternalEmployeeVerdict
} from './employee-action-external-writes'
import { checkVerdictPlaces } from './employee-action-places'
import { createEmployeeActionRecord, type RecordedCall } from './employee-action-record'
import { resolveGitContentVerdicts } from './employee-git-readonly-preflight'
import {
  type EmployeeActionVerdict,
  type EmployeeToolCall,
  judgeEmployeeAction
} from './employee-action-rules'
import { isEntranceCall, isUselessWait, WAIT_COMMAND_REFUSAL } from './employee-entrance-calls'
import { sharedFilesOf } from './employee-shared-file-guard'
import { isRepeatOfTurn } from './employee-repeats'
import { noteOwnServer, ownPageVerdicts } from './employee-own-pages'
import { typedStartRefusal } from './employee-typed-programs'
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
  /** Whether the chat's server of that name is Pelago's own tool entrance. */
  isEntrance?: (sessionId: string, server: string) => boolean
  /** A request of the chat at that entrance is open and its result will come by itself. */
  hasOpenRequest?: (sessionId: string) => boolean
  readScope?: EmployeeActionDesk['readScope']
  askDelegator?: EmployeeActionDesk['askDelegator']
}

const IN_CHAT: EmployeeActionAnswer = { kind: 'ask-in-chat' }
const ALLOW: EmployeeActionAnswer = { kind: 'allow' }
const refuse = (reason: string): EmployeeActionAnswer => ({ kind: 'refuse', reason })

export function createEmployeeActionDesk(ports: EmployeeActionDeskPorts): EmployeeActionDesk {
  const record = createEmployeeActionRecord(ports)
  const externalReads = createEmployeeExternalReadTracker(ports)

  const atEntrance = (sessionId: string, action: EmployeeActionRequest['action']): boolean =>
    isEntranceCall(action, ports.isEntrance && ((server) => ports.isEntrance!(sessionId, server)))

  /** Another engine calls some of the owner's tool servers by itself. */
  const noteToolUses = ({ sessionId, action, failed }: EmployeeActionResult): void => {
    const employee = ports.employeeOf(sessionId)
    for (const part of employee ? partsOf(action) : []) {
      if (employee && part.kind === 'tool' && !part.isMaybeOther) {
        void noteEngineToolCall({ botId: employee.bot.id, sessionId, server: part.server, failed })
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
    const { call, decision, waitNotice, sheet } = await buildAskAsIsApprovalSheet({
      verdict,
      request,
      ctx,
      governancePolicy,
      pendingCall: pending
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
              standingPermission: gate.standingPermission,
              ownerSaidSo: gate.ownerSaidSo
            })
          : call
      )
    }
    return done
  }

  const answer = async (request: EmployeeActionRequest): Promise<EmployeeActionAnswer> => {
    noteSessionTurn(request.sessionId, request.turnId)
    const employee = ports.employeeOf(request.sessionId)
    const isTrial = isActiveAutomationTrialSession(request.sessionId)
    if (employee && atEntrance(request.sessionId, request.action)) {
      return employee.bot.paused ? refuse(PAUSED_EMPLOYEE_TOOL_REASON) : ALLOW
    }
    if (isUselessWait(request.action, () => ports.hasOpenRequest?.(request.sessionId) === true)) {
      return refuse(WAIT_COMMAND_REFUSAL)
    }
    const moved = employee ? movedPlaceWordsOfAction(request.action) : null
    if (moved) {
      return refuse(moved)
    }
    // Full access skips the desk except during pre-launch trials, where outward/pay/irreversible actions must still ask.
    if (!employee || (request.permission === 'full-access' && !isTrial)) {
      return IN_CHAT
    }
    if (
      request.action.kind === 'command' &&
      isPelagoBotRunResultShellCommand(request.action.command.trim())
    ) {
      return employee.bot.paused ? refuse(PAUSED_EMPLOYEE_TOOL_REASON) : ALLOW
    }
    if (!(await ports.actsForOwner(request.sessionId, request.turnId))) {
      return IN_CHAT
    }
    if (employee.bot.paused) { return refuse(PAUSED_EMPLOYEE_TOOL_REASON) }
    const turnedBack = typedStartRefusal(request) ?? (isRepeatOfTurn(request) ? REPEAT_REFUSAL : null)
    if (turnedBack) { return refuse(turnedBack) }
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
    const actionScope = {
      ...ctx,
      governancePolicy,
      isIsolatedStep: employee.isIsolatedStep
    }
    const judged = (await ownPageVerdicts(action, employee, governancePolicy)) ?? await resolveGitContentVerdicts(
      judgeEmployeeAction(action, {
        ...actionScope,
        isAutomationTrial: isTrial,
        engine: request.engine,
        generation: request.generation
      }),
      actionScope
    )
    const sharedFiles = await sharedFilesOf(action, ctx)
    const [turnedDown = sharedFiles.refusal] = judged.flatMap((verdict) => (verdict.answer === 'refuse' ? [verdict.reason] : []))
    if (turnedDown) {
      return refuse(turnedDown)
    }
    const verdicts =
      sharedFiles.call && governancePolicy !== 'autonomous' ? [{ answer: 'ask' as const, call: sharedFiles.call }] : judged
    const answers = new Set(verdicts.map((verdict) => verdict.answer))
    const asIs = verdicts.find((verdict) => verdict.answer === 'ask-as-is')
    const externalVerdicts = verdicts.filter(
      (verdict): verdict is ExternalEmployeeVerdict => verdict.answer === 'ask-external'
    )
    const places = await checkVerdictPlaces(verdicts, actionScope)
    if (!places.ok && places.refusal) {
      return refuse(places.refusal)
    }
    return record.withSharedWriteGuard(action, request, ctx, async () => {
    const isMixed = answers.has('ask') && answers.has('ask-in-chat')
    if (asIs?.answer === 'ask-as-is' || !places.ok || isMixed) {
      return askAsIs(
        asIs?.answer === 'ask-as-is' ? asIs : describeAskAsIsAction(request.action),
        request,
        ctx,
        governancePolicy
      )
    }
    let externalRecorded: RecordedCall[] = []
    if (externalVerdicts.length > 0) {
      const extRes = await handleExternalEmployeeActions({
        verdicts: externalVerdicts,
        request,
        ctx,
        governancePolicy
      })
      if (extRes.kind === 'answer') {
        return extRes.answer
      }
      externalRecorded = extRes.recorded
    }
    const calls = verdicts.flatMap((verdict) =>
      'call' in verdict && verdict.call ? [verdict.call] : []
    )
    if (answers.has('ask-in-chat')) {
      const prior =
        calls.length === 1 ? await wasGivenBefore(calls[0]!, ctx, governancePolicy) : null
      const recorded: RecordedCall[] = [
        ...(prior ? [withApprovalMeta(calls[0]!, prior)] : calls),
        ...externalRecorded
      ]
      await record.expect(request, ctx, recorded, { askedInChat: !prior })
      if (prior) {
        externalReads.onAllowed(request)
      }
      return prior ? ALLOW : IN_CHAT
    }
    const asked = verdicts.flatMap((verdict) => (verdict.answer === 'ask' ? [verdict.call] : []))
    const scriptPins = verdicts.flatMap((verdict) =>
      verdict.answer === 'pass' && verdict.scriptPins ? verdict.scriptPins : []
    )
    if (asked.length === 0) {
      await record.expect(request, ctx, [...calls, ...externalRecorded])
      if (scriptPins.length > 0) {
        const pinRefusal = await verifyOrdinaryWorkScriptPins(scriptPins, ctx)
        if (pinRefusal) {
          return refuse(pinRefusal)
        }
      }
      externalReads.onAllowed(request)
      return ALLOW
    }
    const approved = await askEach(asked, ctx)
    if (!Array.isArray(approved)) {
      return approved as EmployeeActionAnswer
    }
    const others = calls.filter((call) => !asked.includes(call))
    await record.expect(request, ctx, [...approved, ...others, ...externalRecorded])
    if (scriptPins.length > 0) {
      const pinRefusal = await verifyOrdinaryWorkScriptPins(scriptPins, ctx)
      if (pinRefusal) {
        return refuse(pinRefusal)
      }
    }
    externalReads.onAllowed(request)
    return ALLOW
    })
  }

  return {
    covers: (sessionId) => ports.employeeOf(sessionId) !== null,
    answer: async (request) => noteOwnServer(await answer(request), request, ports.employeeOf(request.sessionId)),
    toolServerFailed: (server) => void noteServerNotStarted(server),
    ended: (result) => {
      if (atEntrance(result.sessionId, result.action)) {
        return
      }
      externalReads.onEnded(result)
      noteToolUses(result)
      record.ended(result)
    },
    typed: record.typed,
    ...(ports.readScope ? { readScope: ports.readScope } : {}),
    ...(ports.askDelegator ? { askDelegator: ports.askDelegator } : {})
  }
}
