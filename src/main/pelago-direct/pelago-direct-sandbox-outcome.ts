// Post-execution audit, undo hint, journal row, and overflow framing for sandboxed Direct tools.
import { emitSandboxedDiffJournalItem } from './pelago-direct-background-promotion-dispatch'
import { directFileToolPath, isDirectFileChangeTool } from './pelago-direct-file-write-tools'
import type { PendingDirectToolCall } from './pelago-direct-stream-iteration'
import type { PelagoDirectToolName } from './pelago-direct-tool-definitions'
import { markDirectSessionFileWritten } from './pelago-direct-tool-dispatch'
import type { EmitDirectToolRowFn } from './pelago-direct-tool-dispatch-executors'
import {
  makeDirectToolResultWithOverflow,
  makeFencedUntrustedToolResultWithOverflow,
  type DirectToolDispatchContext,
  type DirectToolDispatchOutcome
} from './pelago-direct-tool-dispatch-helpers'
import {
  recordPostExecutionAudit,
  type PreExecutionAuditState
} from './pelago-direct-tool-exec-gate'
import type { DirectToolExecutionOutput } from './pelago-direct-tool-runner'
import { finalizeDirectUndoAndHint } from './pelago-direct-undo-tool-def'

export async function finalizeSandboxedToolOutcome(args: {
  call: PendingDirectToolCall
  toolName: Exclude<PelagoDirectToolName, 'ask_user_question' | 'run_batch_script'>
  parsedArgs: Record<string, unknown>
  liveCtx: DirectToolDispatchContext
  preAudit: PreExecutionAuditState
  executed: DirectToolExecutionOutput
  emitToolRow: EmitDirectToolRowFn
}): Promise<DirectToolDispatchOutcome> {
  const { call, toolName, parsedArgs, liveCtx, preAudit, executed, emitToolRow } = args
  if (!executed.isError && isDirectFileChangeTool(toolName)) {
    markDirectSessionFileWritten(liveCtx.sessionId)
    const changedPath = directFileToolPath(toolName, parsedArgs)
    if (changedPath) {
      liveCtx.pelagoDirectCollab?.notifyWorkspaceFileChanged?.({
        sessionId: liveCtx.sessionId,
        path: changedPath,
        cwd: liveCtx.launchDirectory
      })
    }
  }
  await recordPostExecutionAudit(call, parsedArgs, liveCtx, preAudit, {
    isError: executed.isError,
    interrupted: liveCtx.signal.aborted,
    diffPatch: executed.diff?.patch,
    webAuditMeta: executed.webAuditMeta,
    vaultAuditMeta: executed.vaultAuditMeta,
    browserAuditMeta: executed.browserAuditMeta
  })
  const target = preAudit.fileTarget
  const { sessionId, turnId, botId } = liveCtx
  const together =
    !executed.isError && isDirectFileChangeTool(toolName) && target?.before?.existed && turnId && botId
      ? await liveCtx.pelagoDirectCollab
          ?.filesMadeTogether?.({ botId, sessionId, turnId, path: target.absPath })
          .catch(() => null)
      : null
  const finished = finalizeDirectUndoAndHint(toolName, parsedArgs, executed, liveCtx, preAudit)
  const resultText = together ? `${finished}\n${together}` : finished
  if (liveCtx.signal.aborted) {
    emitToolRow('failed', executed.text || 'Tool call interrupted.', 'interrupted')
    return { kind: 'interrupted' }
  }
  emitToolRow(
    executed.isError ? 'failed' : 'completed',
    resultText,
    undefined,
    executed.webSearchResults,
    executed.untrustedSourceLabel
  )
  emitSandboxedDiffJournalItem(liveCtx, executed.diff)
  if (executed.untrustedSourceLabel) {
    return makeFencedUntrustedToolResultWithOverflow(
      call,
      executed.untrustedSourceLabel,
      resultText,
      executed.isError,
      liveCtx,
      executed.images
    )
  }
  return makeDirectToolResultWithOverflow(
    call,
    resultText,
    executed.isError,
    liveCtx,
    executed.images
  )
}
