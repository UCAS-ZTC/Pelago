// Isolated worker_threads + VM sandbox runner for De-Toxified PTC (`run_batch_script`).
// Zero sh(), zero execSync, zero raw fs/net/fetch; every pelagoTool() call routes through Pelago Direct governance + DLP.
import { spawnWorkerThread } from '../../worker-threads/worker-thread-spawn'
import { scrubDirectToolText } from '../pelago-direct-output-sanitizer'
import {
  clampPtcInt,
  formatPtcBatchOutput,
  PTC_DEFAULT_MAX_SUB_CALLS,
  PTC_DEFAULT_TIMEOUT_MS,
  PTC_MAX_LOG_LINES,
  PTC_MAX_OUTPUT_BYTES,
  PTC_MAX_SINGLE_SUB_CALL_ARGS_BYTES,
  PTC_MAX_SUB_CALLS,
  PTC_MAX_TIMEOUT_MS,
  PTC_TOOL_NAME,
  validatePtcScriptSource,
  type RunPtcBatchScriptOptions,
  type RunPtcBatchScriptResult
} from './pelago-direct-ptc-types'
import { PTC_ISOLATED_WORKER_SOURCE } from './pelago-direct-ptc-worker-source'

/**
 * Executes a small JS orchestration script inside an isolated Worker + locked-down VM context.
 * Every `await pelagoTool(name, args)` call is whitelisted, rate-bounded, and executed via `options.invokeTool`.
 */
export async function runPelagoPtcBatchScript(
  options: RunPtcBatchScriptOptions
): Promise<RunPtcBatchScriptResult> {
  const secrets = options.vaultSecrets ?? []
  const maxOutputBytes = clampPtcInt(options.maxOutputBytes, PTC_MAX_OUTPUT_BYTES, 1024, PTC_MAX_OUTPUT_BYTES)
  const timeoutMs = clampPtcInt(options.timeoutMs, PTC_DEFAULT_TIMEOUT_MS, 500, PTC_MAX_TIMEOUT_MS)
  const maxSubCalls = clampPtcInt(options.maxSubCalls, PTC_DEFAULT_MAX_SUB_CALLS, 1, PTC_MAX_SUB_CALLS)

  const makeFailure = (
    errorMessage: string,
    errorCode: NonNullable<RunPtcBatchScriptResult['errorCode']>,
    extra: { logs?: string[]; subCallsExecuted?: number; subCallTrace?: { name: string; isError: boolean }[]; timedOut?: boolean; aborted?: boolean } = {}
  ): RunPtcBatchScriptResult => ({
    ok: false,
    outputText: formatPtcBatchOutput({
      ok: false,
      errorMessage,
      logs: extra.logs ?? [],
      subCallTrace: extra.subCallTrace ?? [],
      secrets,
      maxOutputBytes
    }),
    logs: extra.logs ?? [],
    subCallsExecuted: extra.subCallsExecuted ?? 0,
    subCallTrace: extra.subCallTrace ?? [],
    timedOut: Boolean(extra.timedOut),
    aborted: Boolean(extra.aborted),
    errorCode
  })

  const validated = validatePtcScriptSource(options.script)
  if (!validated.ok) {
    return makeFailure(validated.reason, validated.code)
  }
  if (options.signal?.aborted) {
    return makeFailure('PTC batch script aborted before start.', 'aborted', { aborted: true })
  }

  return await new Promise<RunPtcBatchScriptResult>((resolve) => {
    const logs: string[] = []
    const subCallTrace: { name: string; isError: boolean }[] = []
    const runController = new AbortController()
    let settled = false
    let subCallsExecuted = 0

    const worker = spawnWorkerThread(PTC_ISOLATED_WORKER_SOURCE, {
      name: 'pelago-ptc-sandbox',
      eval: true,
      workerData: { script: validated.script, timeoutMs, maxLogLines: PTC_MAX_LOG_LINES },
      resourceLimits: { maxOldGenerationSizeMb: 48, maxYoungGenerationSizeMb: 16, stackSizeMb: 4 }
    })

    const cleanupAndResolve = (result: RunPtcBatchScriptResult): void => {
      if (settled) { return }
      settled = true
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onExternalAbort)
      runController.abort()
      void worker.terminate().catch(() => undefined)
      resolve(result)
    }

    const onExternalAbort = (): void => {
      cleanupAndResolve(
        makeFailure('PTC batch script aborted.', 'aborted', { logs, subCallsExecuted, subCallTrace, aborted: true })
      )
    }
    options.signal?.addEventListener('abort', onExternalAbort, { once: true })

    const timer = setTimeout(() => {
      cleanupAndResolve(
        makeFailure(`PTC batch script timed out after ${timeoutMs}ms.`, 'timeout', {
          logs, subCallsExecuted, subCallTrace, timedOut: true
        })
      )
    }, timeoutMs)
    timer.unref()

    const handleToolCall = async (msg: { id: number; name: string; args: Record<string, unknown> }): Promise<void> => {
      const toolName = typeof msg.name === 'string' ? msg.name.trim() : ''
      const reply = (payload: { error?: string; text?: string; isError?: boolean }) => {
        if (!settled) { worker.postMessage({ type: 'tool_result', id: msg.id, ...payload }) }
      }
      if (!toolName || toolName === PTC_TOOL_NAME || toolName === 'ask_user_question') {
        reply({ error: `Tool "${toolName || '(empty)'}" is not permitted inside ${PTC_TOOL_NAME}.` })
        return
      }
      if (options.allowedToolNames && !options.allowedToolNames.has(toolName)) {
        reply({ error: `Tool "${toolName}" is not whitelisted for this PTC session.` })
        return
      }
      if (subCallsExecuted >= maxSubCalls) {
        reply({ error: `PTC sub-call limit exceeded (max ${maxSubCalls} tool calls per script).` })
        return
      }
      const argsObj = msg.args && typeof msg.args === 'object' && !Array.isArray(msg.args) ? msg.args : {}
      if (Buffer.byteLength(JSON.stringify(argsObj), 'utf8') > PTC_MAX_SINGLE_SUB_CALL_ARGS_BYTES) {
        reply({ error: `Tool "${toolName}" arguments exceed ${PTC_MAX_SINGLE_SUB_CALL_ARGS_BYTES} byte limit.` })
        return
      }
      subCallsExecuted += 1
      try {
        const res = await options.invokeTool({ name: toolName, args: argsObj }, runController.signal)
        const scrubbedText = scrubDirectToolText(res.text, secrets)
        subCallTrace.push({ name: toolName, isError: res.isError })
        reply({ text: scrubbedText, isError: res.isError })
      } catch (err) {
        const errMsg = scrubDirectToolText(err instanceof Error ? err.message : String(err), secrets)
        subCallTrace.push({ name: toolName, isError: true })
        reply({ error: errMsg })
      }
    }

    worker.on('message', (raw: unknown) => {
      if (settled || !raw || typeof raw !== 'object') { return }
      const msg = raw as Record<string, unknown>
      if (msg.type === 'log' && typeof msg.line === 'string') {
        if (logs.length < PTC_MAX_LOG_LINES) { logs.push(scrubDirectToolText(msg.line, secrets)) }
        return
      }
      if (msg.type === 'tool_call' && typeof msg.id === 'number') {
        void handleToolCall({
          id: msg.id,
          name: typeof msg.name === 'string' ? msg.name : '',
          args: msg.args && typeof msg.args === 'object' && !Array.isArray(msg.args)
            ? (msg.args as Record<string, unknown>)
            : {}
        })
        return
      }
      if (msg.type === 'done') {
        cleanupAndResolve({
          ok: true,
          resultValue: msg.result,
          outputText: formatPtcBatchOutput({ ok: true, resultValue: msg.result, logs, subCallTrace, secrets, maxOutputBytes }),
          logs,
          subCallsExecuted,
          subCallTrace,
          timedOut: false,
          aborted: false
        })
        return
      }
      if (msg.type === 'error') {
        const errMsg = typeof msg.message === 'string' ? msg.message : 'PTC script runtime error.'
        cleanupAndResolve(
          makeFailure(errMsg, errMsg.includes('PTC sub-call limit exceeded') ? 'sub_call_limit' : 'runtime_error', {
            logs, subCallsExecuted, subCallTrace
          })
        )
      }
    })

    worker.on('error', (err) => {
      cleanupAndResolve(
        makeFailure(err instanceof Error ? err.message : String(err), 'worker_error', {
          logs, subCallsExecuted, subCallTrace
        })
      )
    })
    worker.on('exit', (code) => {
      if (!settled) {
        cleanupAndResolve(
          makeFailure(`PTC sandbox worker exited unexpectedly (code=${code}).`, 'worker_error', {
            logs, subCallsExecuted, subCallTrace
          })
        )
      }
    })
  })
}
