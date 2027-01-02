// Puts what an employee on another engine did into the same record as Pelago Direct's work, with an undo where
// the earlier content was saved before the engine went on or verified from the engine's diff against the live file.
import { BoundedMap } from '../../shared/collections/bounded-map'
import type { OwnerSaidSoApproval } from '../bots/pelago-org/pelago-owner-said-so'
import type { WorkflowCallApproval } from '../bots/pelago-pipelines/pelago-workflow-tool-approval'
import type { StandingPermissionApproval } from '../pelago-direct/pelago-direct-standing-approval'
import type { PreExecutionAuditState } from '../pelago-direct/pelago-direct-tool-exec-audit'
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
import type { EmployeeActionRequest, EmployeeActionResult, EmployeeTypedInput } from './employee-action'
import type { EmployeeActionDeskPorts } from './employee-action-desk'
import type { EmployeeToolCall } from './employee-action-rules'
import {
  hasFileMutationParts,
  recordRecoveredFileChanges
} from './employee-file-change-recovery'
import {
  createEmployeeSharedFileGuard,
  type EmployeeSharedFileGuard
} from './employee-shared-file-guard'
import { changedSince } from './employee-unasked-command'
import { recordTyped } from './employee-typed-input'
import { shellLook } from './employee-shell-looks'
import { settleSharedAfterCommand } from '../pelago-direct/pelago-direct-shared-watch'

export type RecordedCall = EmployeeToolCall & {
  approvedProposalId?: string
  workflowApproval?: WorkflowCallApproval
  standingPermission?: StandingPermissionApproval
  ownerSaidSo?: OwnerSaidSoApproval
  preAudit?: PreExecutionAuditState
}

type ExpectedCall = { call: RecordedCall; pre: PreExecutionAuditState }
type Expected = {
  ctx: DirectToolDispatchContext
  calls: ExpectedCall[]
  /** The chat's own question decided it; a call that failed may never have run. */
  askedInChat: boolean
}

const MAX_EXPECTED = 400
const MAX_RECORDED = 1024

/** Non-file commands an engine makes without asking. */
function unaskedCommands(action: EmployeeAction): EmployeeToolCall[] {
  return partsOf(action).flatMap((part): EmployeeToolCall[] =>
    part.kind === 'command'
      ? [{ tool: 'run_shell', args: { command: part.command, ...(part.cwd ? { cwd: part.cwd } : {}) } }]
      : []
  )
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
  withSharedWriteGuard: EmployeeSharedFileGuard['withGuard']
  ended: (result: EmployeeActionResult) => void
  typed: (input: EmployeeTypedInput) => void
} {
  const sharedGuard = createEmployeeSharedFileGuard()
  const expected = new Map<string, Expected>()
  const recorded = new BoundedMap<string, true>({ maxEntries: MAX_RECORDED })
  /** Up to when the changes in a chat's folders are in the record, so that none is told twice. */
  const checkedUntil = new BoundedMap<string, number>({ maxEntries: MAX_EXPECTED })
  /** One after the other: the record keeps the order of the work, and each change is compared with the file before
   *  the next one is looked at. */
  let writing: Promise<void> = Promise.resolve()
  const keyOf = (sessionId: string, callId: string): string => JSON.stringify([sessionId, callId])

  const recordUnasked = async (
    result: EmployeeActionResult,
    checkedBefore: number
  ): Promise<void> => {
    const employee = ports.employeeOf(result.sessionId)
    const hasFiles = !result.failed && !result.isReadOnlyUnlessAsked && hasFileMutationParts(result)
    const { unaskedSince } = result
    // A command that is known to have run may have changed files before it failed.
    const commands =
      result.isReadOnlyUnlessAsked || (result.failed && unaskedSince === undefined)
        ? []
        : unaskedCommands(result.action)
    if (!employee || (!hasFiles && commands.length === 0)) {
      return
    }
    const ctx = await ports.context(employee, {
      sessionId: result.sessionId,
      ...(result.turnId ? { turnId: result.turnId } : {}),
      folder: result.folder,
      permission: 'ask',
      signal: new AbortController().signal
    })
    if (hasFiles) {
      await recordRecoveredFileChanges(result, ctx, employee)
    }
    const auditedCommands = commands.filter(
      ({ args }) => shellLook(String(args.command), textOf(args.cwd), ctx) === null
    )
    for (const call of auditedCommands) {
      const pre = unaskedSince === undefined ? {} : await changedSince(Math.max(unaskedSince, checkedBefore), ctx)
      const notice = await settleSharedAfterCommand(pre, ctx, result.callId)
      if (notice) {
        result.tell?.(notice)
      }
      await recordPostExecutionAudit(pendingCall(call, result.callId), call.args, ctx, pre, { isError: result.failed })
    }
  }

  const recordExpected = async (entry: Expected, result: EmployeeActionResult): Promise<void> => {
    for (const { pre } of entry.calls) {
      const notice = await settleSharedAfterCommand(pre, entry.ctx, result.callId)
      if (notice) {
        result.tell?.(notice)
      }
    }
    if (result.failed && entry.askedInChat) {
      return
    }
    const recordedPaths = new Set<string>()
    let approvedProposalId: string | undefined
    for (const { call, pre } of entry.calls) {
      approvedProposalId ??= pre.approvedProposalId
      if (!result.failed && isDirectFileChangeTool(call.tool) && pre.fileTarget) {
        const key =
          process.platform === 'win32'
            ? pre.fileTarget.absPath.toLowerCase()
            : pre.fileTarget.absPath
        recordedPaths.add(key)
      }
      await recordPostExecutionAudit(
        pendingCall(call, result.callId),
        call.args,
        contextFor(entry.ctx, call),
        pre,
        { isError: result.failed }
      )
    }
    if (!result.failed && hasFileMutationParts(result)) {
      const employee = ports.employeeOf(result.sessionId)
      if (employee) {
        await recordRecoveredFileChanges(result, entry.ctx, employee, {
          approvedProposalId,
          skipAbsPaths: recordedPaths
        })
      }
    }
  }

  return {
    expect: async (request, ctx, calls, options = { askedInChat: false }) => {
      const prepared: ExpectedCall[] = []
      for (const call of calls) {
        const withTool = contextFor(ctx, call)
        if (call.preAudit) {
          prepared.push({ call, pre: call.preAudit })
          continue
        }
        const shared = await resolveAuthorizedSharedDeliverableFlags(call.tool, call.args, withTool)
        const pre = await capturePreExecutionAuditState(
          pendingCall(call, request.callId),
          call.args,
          withTool,
          shared.isAuthorizedSharedDeliverableMutation,
          call.approvedProposalId,
          call.workflowApproval,
          call.standingPermission,
          call.ownerSaidSo
        ).catch(() => ({}))
        prepared.push({ call, pre })
      }
      const key = keyOf(request.sessionId, request.callId)
      recorded.delete(key)
      expected.set(key, {
        ctx,
        calls: prepared,
        askedInChat: options.askedInChat
      })
      const oldest = expected.size > MAX_EXPECTED ? expected.keys().next().value : undefined
      if (oldest !== undefined) {
        expected.delete(oldest)
      }
    },
    withSharedWriteGuard: sharedGuard.withGuard,
    typed: (input) => {
      writing = writing
        .then(() => recordTyped(ports, input))
        .catch((error: unknown) =>
          console.warn('[employee-actions] could not record what an employee typed', error)
        )
    },
    ended: (result) => {
      sharedGuard.ended(result.sessionId, result.callId, result.failed)
      const key = keyOf(result.sessionId, result.callId)
      if (recorded.get(key)) {
        return
      }
      recorded.set(key, true)
      const entry = expected.get(key)
      expected.delete(key)
      writing = writing
        .then(() => {
          const checkedBefore = checkedUntil.get(result.sessionId) ?? 0
          if (entry || result.unaskedSince !== undefined) {
            checkedUntil.set(result.sessionId, Date.now())
          }
          return entry ? recordExpected(entry, result) : recordUnasked(result, checkedBefore)
        })
        .catch((error: unknown) =>
        console.warn('[employee-actions] could not record what an employee changed', error)
      )
    }
  }
}
