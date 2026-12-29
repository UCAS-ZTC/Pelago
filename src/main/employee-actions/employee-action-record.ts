// Puts what an employee on another engine did into the same record as Pelago Direct's work, with an undo where
// the earlier content was saved before the engine went on. What the engine changed without asking is recorded
// too, without an undo: its earlier content was never seen, and a guess could damage work.
import type { WorkflowCallApproval } from '../bots/pelago-pipelines/pelago-workflow-tool-approval'
import type { StandingPermissionApproval } from '../pelago-direct/pelago-direct-standing-approval'
import {
  resolveFileTargetForAudit,
  type PreExecutionAuditState
} from '../pelago-direct/pelago-direct-tool-exec-audit'
import {
  capturePreExecutionAuditState,
  recordPostExecutionAudit
} from '../pelago-direct/pelago-direct-tool-exec-gate'
import {
  resolveAuthorizedSharedDeliverableFlags,
  type DirectToolDispatchContext
} from '../pelago-direct/pelago-direct-tool-dispatch-helpers'
import { isDirectFileChangeTool } from '../pelago-direct/pelago-direct-file-write-tools'
import { type EmployeeAction, partsOf } from './employee-action'
import type { EmployeeActionRequest, EmployeeActionResult } from './employee-action'
import type { EmployeeActionDeskPorts } from './employee-action-desk'
import type { EmployeeToolCall } from './employee-action-rules'
import { shellLook } from './employee-shell-looks'

export type RecordedCall = EmployeeToolCall & {
  approvedProposalId?: string
  workflowApproval?: WorkflowCallApproval
  standingPermission?: StandingPermissionApproval
}

type ExpectedCall = { call: RecordedCall; pre: PreExecutionAuditState }
type Expected = {
  ctx: DirectToolDispatchContext
  calls: ExpectedCall[]
  /** The chat's own question decided it; a call that failed may never have run. */
  askedInChat: boolean
}

const MAX_EXPECTED = 400

/** Calls an engine makes without asking: only what changes something is of interest. */
function unaskedCalls(action: EmployeeAction): EmployeeToolCall[] {
  return partsOf(action).flatMap((part): EmployeeToolCall[] => {
    switch (part.kind) {
      case 'write':
        return part.paths.map((path) => ({ tool: 'write_file', args: { path } }))
      case 'delete':
        return part.paths.map((path) => ({ tool: 'delete_file', args: { path } }))
      case 'command':
        return [
          {
            tool: 'run_shell',
            args: { command: part.command, ...(part.cwd ? { cwd: part.cwd } : {}) }
          }
        ]
      default:
        return []
    }
  })
}

const textOf = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined

const pendingCall = (call: EmployeeToolCall, callId: string) => ({
  callId,
  name: call.tool,
  argsJson: JSON.stringify(call.args)
})

const contextFor = (ctx: DirectToolDispatchContext, call: EmployeeToolCall) =>
  call.mcpMeta ? { ...ctx, mcpToolMeta: new Map([[call.tool, call.mcpMeta]]) } : ctx

export function createEmployeeActionRecord(ports: EmployeeActionDeskPorts): {
  expect: (
    request: EmployeeActionRequest,
    ctx: DirectToolDispatchContext,
    calls: readonly RecordedCall[],
    options?: { askedInChat: boolean }
  ) => Promise<void>
  ended: (result: EmployeeActionResult) => void
} {
  const expected = new Map<string, Expected>()
  const keyOf = (sessionId: string, callId: string): string => JSON.stringify([sessionId, callId])

  const recordUnasked = async (result: EmployeeActionResult): Promise<void> => {
    const employee = ports.employeeOf(result.sessionId)
    const changes =
      result.failed || result.isReadOnlyUnlessAsked ? [] : unaskedCalls(result.action)
    if (!employee || changes.length === 0) {
      return
    }
    const ctx = await ports.context(employee, {
      sessionId: result.sessionId,
      folder: result.folder,
      permission: 'ask',
      signal: new AbortController().signal
    })
    const calls = changes.filter(
      ({ tool, args }) =>
        tool !== 'run_shell' || shellLook(String(args.command), textOf(args.cwd), ctx) === null
    )
    for (const call of calls) {
      const file = isDirectFileChangeTool(call.tool)
        ? await resolveFileTargetForAudit(call.tool, call.args, ctx)
        : null
      await recordPostExecutionAudit(
        pendingCall(call, result.callId),
        call.args,
        ctx,
        file?.ok
          ? {
              fileTarget: {
                absPath: file.absPath,
                displayPath: file.displayPath,
                before: {
                  kind: 'exec_file_before',
                  existed: true,
                  path: file.absPath,
                  displayPath: file.displayPath,
                  zoneKind: employee.isIsolatedStep ? 'worktree' : 'bot_workspace',
                  sha256: null,
                  byteLength: 0,
                  irreversible: true,
                  snapshotOmittedReason: 'not_seen_before'
                }
              }
            }
          : {},
        { isError: false }
      )
    }
  }

  const recordExpected = async (entry: Expected, result: EmployeeActionResult): Promise<void> => {
    if (result.failed && entry.askedInChat) {
      return
    }
    for (const { call, pre } of entry.calls) {
      await recordPostExecutionAudit(
        pendingCall(call, result.callId),
        call.args,
        contextFor(entry.ctx, call),
        pre,
        { isError: result.failed }
      )
    }
  }

  return {
    expect: async (request, ctx, calls, options = { askedInChat: false }) => {
      const prepared: ExpectedCall[] = []
      for (const call of calls) {
        const withTool = contextFor(ctx, call)
        const shared = await resolveAuthorizedSharedDeliverableFlags(call.tool, call.args, withTool)
        const pre = await capturePreExecutionAuditState(
          pendingCall(call, request.callId),
          call.args,
          withTool,
          shared.isAuthorizedSharedDeliverableMutation,
          call.approvedProposalId,
          call.workflowApproval,
          call.standingPermission
        ).catch(() => ({}))
        prepared.push({ call, pre })
      }
      expected.set(keyOf(request.sessionId, request.callId), {
        ctx,
        calls: prepared,
        askedInChat: options.askedInChat
      })
      const oldest = expected.size > MAX_EXPECTED ? expected.keys().next().value : undefined
      if (oldest !== undefined) {
        expected.delete(oldest)
      }
    },
    ended: (result) => {
      const key = keyOf(result.sessionId, result.callId)
      const entry = expected.get(key)
      expected.delete(key)
      void (entry ? recordExpected(entry, result) : recordUnasked(result)).catch((error: unknown) =>
        console.warn('[employee-actions] could not record what an employee changed', error)
      )
    }
  }
}
