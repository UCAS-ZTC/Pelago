// Full-governance dispatcher bridge for `run_batch_script`: every `pelagoTool()` call routes through `dispatchDirectToolCall`.
import type { PendingDirectToolCall } from '../pelago-direct-stream-iteration'
import {
  makeDirectToolResultWithOverflow,
  type DirectToolDispatchContext,
  type DirectToolDispatchOutcome
} from '../pelago-direct-tool-dispatch-helpers'
import type { EmitDirectToolRowFn } from '../pelago-direct-tool-dispatch-executors'
import { runPelagoPtcBatchScript } from './pelago-direct-ptc-runner'
import { PTC_TOOL_NAME } from './pelago-direct-ptc-types'

type DirectSubCallDispatcher = (
  call: PendingDirectToolCall,
  ctx: DirectToolDispatchContext
) => Promise<DirectToolDispatchOutcome>

function optionalFiniteInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : undefined
}

/**
 * Runs a PTC script with every `pelagoTool(name, args)` call routed through `dispatchSubCall`,
 * enforcing the exact same `classifyDirectToolPolicy`, Company Mode A/B/C execution governance,
 * interactive approvals, path sandbox, and `scrubDirectToolText` DLP as top-level tool calls.
 */
export async function dispatchDirectPtcBatchToolCall(args: {
  call: PendingDirectToolCall
  parsedArgs: Record<string, unknown>
  liveCtx: DirectToolDispatchContext
  emitToolRow: EmitDirectToolRowFn
  dispatchSubCall: DirectSubCallDispatcher
}): Promise<DirectToolDispatchOutcome> {
  const { call, parsedArgs, liveCtx, emitToolRow, dispatchSubCall } = args
  if (liveCtx.ptcNestingDepth && liveCtx.ptcNestingDepth > 0) {
    const msg = `Nested "${PTC_TOOL_NAME}" calls are forbidden.`
    emitToolRow('failed', msg)
    return makeDirectToolResultWithOverflow(call, msg, true, liveCtx)
  }
  const script = typeof parsedArgs.script === 'string' ? parsedArgs.script : ''
  const timeoutMs = optionalFiniteInt(parsedArgs.timeout_ms)
  const maxSubCalls = optionalFiniteInt(parsedArgs.max_calls)
  let subSeq = 0
  let interrupted = false

  const ptcRes = await runPelagoPtcBatchScript({
    script,
    timeoutMs,
    maxSubCalls,
    vaultSecrets: liveCtx.secrets,
    signal: liveCtx.signal,
    invokeTool: async (req, subSignal) => {
      subSeq += 1
      const subCall: PendingDirectToolCall = {
        callId: `${call.callId}:ptc:${subSeq}`,
        name: req.name,
        argsJson: JSON.stringify(req.args)
      }
      const subOutcome = await dispatchSubCall(subCall, {
        ...liveCtx,
        signal: subSignal,
        ptcNestingDepth: (liveCtx.ptcNestingDepth ?? 0) + 1
      })
      if (subOutcome.kind === 'interrupted') {
        interrupted = true
        return { text: 'Sub-tool call interrupted.', isError: true }
      }
      if (subOutcome.part.kind === 'tool_result') {
        return { text: subOutcome.part.text, isError: Boolean(subOutcome.part.isError) }
      }
      return { text: 'Unexpected non-tool-result outcome.', isError: true }
    }
  })

  if (interrupted || liveCtx.signal.aborted || ptcRes.aborted) {
    emitToolRow('failed', ptcRes.outputText || 'PTC batch script interrupted.', 'interrupted')
    return { kind: 'interrupted' }
  }
  emitToolRow(ptcRes.ok ? 'completed' : 'failed', ptcRes.outputText)
  return makeDirectToolResultWithOverflow(call, ptcRes.outputText, !ptcRes.ok, liveCtx)
}
