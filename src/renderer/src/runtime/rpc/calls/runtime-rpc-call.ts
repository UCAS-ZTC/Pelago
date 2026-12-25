import { waitForPromiseWithSignal } from '../../../../../shared/concurrency/abort-signal-reason'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { ORCHESTRATION_CONTRACT_VERSION } from '../../../../../shared/orchestration/orchestration-runtime-capabilities'
import type {
  RuntimeRpcResponse,
  RuntimeRpcSuccess
} from '../../../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import type { RuntimeStatus } from '../../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import { withBrowserPaneUiRuntimeRpcSource } from '../../../../../shared/remote-runtime/rpc/runtime-rpc-feature-interaction-source'
import { createRuntimeRpcAbortError } from './abortable-runtime-environment-call'
import { callRuntimeEnvironmentWithRevision } from './runtime-rpc-environment-call'
import { RuntimeRpcCallError } from './runtime-rpc-result'
import { hasRecentUserGestureFor, isBackgroundRuntimeCall } from './runtime-rpc-background-read'
import { captureRuntimeEnvironmentRequestRevision } from '../environment-revisions/runtime-environment-revision'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { ensureRuntimeEnvironmentCompatible } from '../compatibility/runtime-compatibility-probe'

type RuntimeRpcCallOptions = {
  timeoutMs?: number
  suppressFeatureInteraction?: boolean
  reuseRecentCompatibilityFailure?: boolean
  skipCompatibilityCheck?: boolean
  signal?: AbortSignal
  /** Stops waiting for compatibility without changing how the admitted RPC is transported. */
  admissionSignal?: AbortSignal
  expectedEnvironmentPairingRevision?: number
  expectedEnvironmentRuntimeId?: string
  beforeSend?: () => void
  paramsForStatus?: (status: RuntimeStatus | null) => unknown
  /** A poll or refresh the user didn't ask for: no use of an idle WSL host (#46567). */
  background?: boolean
  /** The user asked for it: it may wake a WSL host Orca stopped idle. Defaults to a recent gesture. */
  wake?: boolean
  /** A paired host keeps this orchestration write's receipt under this key, as local IPC does.
   *  Not with `signal`: an abortable call carries none. */
  orchestrationRequestId?: string
}

async function callLocalRuntimeRpc(
  method: string,
  params: unknown,
  options: RuntimeRpcCallOptions
): Promise<RuntimeRpcResponse<unknown>> {
  const callId = createNonSecureContextUuid()
  const timeoutMs =
    typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? Math.floor(options.timeoutMs)
      : undefined
  const cancelInMain = (): void => {
    window.api.runtime.cancelCall?.(callId)
  }
  const ipcPromise = window.api.runtime.call({
    callId,
    method,
    params,
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    ...(options.orchestrationRequestId
      ? {
          orchestration: {
            contractVersion: ORCHESTRATION_CONTRACT_VERSION,
            requestId: options.orchestrationRequestId
          }
        }
      : {})
  })
  if (!options.signal && timeoutMs === undefined) {
    return ipcPromise
  }
  return new Promise<RuntimeRpcResponse<unknown>>((resolve, reject) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const cleanup = (): void => {
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
      options.signal?.removeEventListener('abort', onAbort)
    }
    const finishResolve = (value: RuntimeRpcResponse<unknown>): void => {
      if (settled) {
        return
      }
      settled = true
      cleanup()
      resolve(value)
    }
    const finishReject = (error: unknown): void => {
      if (settled) {
        return
      }
      settled = true
      cleanup()
      reject(error)
    }
    const onAbort = (): void => {
      cancelInMain()
      finishReject(createRuntimeRpcAbortError())
    }
    if (options.signal) {
      if (options.signal.aborted) {
        onAbort()
        return
      }
      options.signal.addEventListener('abort', onAbort, { once: true })
    }
    if (timeoutMs !== undefined) {
      timer = setTimeout(() => {
        cancelInMain()
        finishReject(new Error(`Runtime RPC '${method}' timed out after ${timeoutMs}ms`))
      }, timeoutMs)
    }
    ipcPromise.then(finishResolve, finishReject)
  })
}

export async function callRuntimeRpc<TResult>(
  target: RuntimeClientTarget,
  method: string,
  params?: unknown,
  options: RuntimeRpcCallOptions = {}
): Promise<TResult> {
  return (await callRuntimeRpcResponse<TResult>(target, method, params, options)).result
}

export async function callRuntimeRpcResponse<TResult>(
  target: RuntimeClientTarget,
  method: string,
  params?: unknown,
  options: RuntimeRpcCallOptions = {}
): Promise<RuntimeRpcSuccess<TResult>> {
  if (options.signal?.aborted || options.admissionSignal?.aborted) {
    throw createRuntimeRpcAbortError()
  }
  const background = isBackgroundRuntimeCall(options.background, params)
  // Captured before any await: only a call made while the user acts may boot a stopped host.
  const wake =
    options.wake ??
    (!background && target.kind === 'environment' && hasRecentUserGestureFor(target.environmentId))
  const expectedEnvironmentPairingRevision =
    target.kind === 'environment'
      ? captureRuntimeEnvironmentRequestRevision(
          target.environmentId,
          options.expectedEnvironmentPairingRevision
        )
      : undefined
  const compatibilityStatus =
    target.kind === 'environment' &&
    method !== 'status.get' &&
    options.skipCompatibilityCheck !== true
      ? await waitForPromiseWithSignal(
          ensureRuntimeEnvironmentCompatible(target.environmentId, {
            ...options,
            expectedEnvironmentPairingRevision,
            wake
          }),
          options.admissionSignal ?? options.signal
        )
      : null
  if (options.signal?.aborted || options.admissionSignal?.aborted) {
    throw createRuntimeRpcAbortError()
  }
  const selectedParams = options.paramsForStatus
    ? options.paramsForStatus(compatibilityStatus)
    : params
  const nextParams = options.suppressFeatureInteraction
    ? withBrowserPaneUiRuntimeRpcSource(selectedParams)
    : selectedParams
  options.beforeSend?.()
  const response =
    target.kind === 'local'
      ? await callLocalRuntimeRpc(method, nextParams, options)
      : await callRuntimeEnvironmentWithRevision({
          environmentId: target.environmentId,
          method,
          params: nextParams,
          timeoutMs: options.timeoutMs,
          signal: options.signal,
          expectedEnvironmentPairingRevision,
          expectedEnvironmentRuntimeId:
            options.expectedEnvironmentRuntimeId ??
            (options.paramsForStatus ? compatibilityStatus?.runtimeId : undefined),
          background,
          wake,
          ...(options.orchestrationRequestId
            ? { orchestrationRequestId: options.orchestrationRequestId }
            : {})
        })
  const envelope = response as RuntimeRpcResponse<TResult>
  if (!envelope.ok) {
    throw new RuntimeRpcCallError(envelope, target)
  }
  return envelope
}
