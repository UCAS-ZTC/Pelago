import type {
  RuntimeRpcFailure,
  RuntimeRpcResponse
} from '../../../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'

// Why: the CLI reads the same flattened tokens, so the matcher lives in shared and both clients use one copy.

/** A local identity guard rejected the request before dispatch, not a lost reply. */
export class RuntimeConnectionChangedBeforeSendError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RuntimeConnectionChangedBeforeSendError'
  }
}

export class RuntimeRpcCallError extends Error {
  readonly code: string
  readonly response: RuntimeRpcFailure
  /** The runtime that refused, when the caller knows it: its words call it "this computer". */
  readonly target?: RuntimeClientTarget

  constructor(response: RuntimeRpcFailure, target?: RuntimeClientTarget) {
    super(response.error.message)
    this.name = 'RuntimeRpcCallError'
    this.code = response.error.code
    this.response = response
    this.target = target
  }
}

export function unwrapRuntimeRpcResult<TResult>(response: RuntimeRpcResponse<TResult>): TResult {
  if (response.ok === false) {
    throw new RuntimeRpcCallError(response)
  }
  return response.result
}

// Mobile tokens refuse nonallowlisted methods as forbidden; surface one scope banner instead of empty/retrying UI.
export function isRuntimeScopeForbiddenError(error: unknown): boolean {
  return error instanceof RuntimeRpcCallError && error.code === 'forbidden'
}

/** Matches structured RPC errors across local IPC, remote WebSocket, and wrapped message suffixes. */
export function hasRuntimeRpcErrorCode(error: unknown, code: string): boolean {
  if (error instanceof RuntimeRpcCallError) {
    const data = error.response.error.data
    return (
      error.code === code ||
      error.message.includes(code) ||
      (typeof data === 'object' &&
        data !== null &&
        (data as { code?: unknown }).code === code)
    )
  }
  if (typeof error === 'object' && error !== null) {
    const rec = error as { code?: unknown; message?: unknown; data?: { code?: unknown } }
    if (rec.code === code || rec.data?.code === code) {
      return true
    }
    if (typeof rec.message === 'string' && rec.message.includes(code)) {
      return true
    }
  }
  return error instanceof Error && error.message.includes(code)
}

export function isScreenAskConflictRpcError(error: unknown): boolean {
  if (error instanceof RuntimeRpcCallError) {
    const data = error.response.error.data
    return (
      error.code === 'screen_ask_conflict' ||
      (typeof data === 'object' &&
        data !== null &&
        (data as { statusCode?: unknown }).statusCode === 409)
    )
  }
  if (typeof error === 'object' && error !== null) {
    const rec = error as { name?: unknown; code?: unknown; statusCode?: unknown }
    if (
      rec.name === 'ScreenAskConflictError' ||
      rec.code === 'screen_ask_conflict' ||
      rec.statusCode === 409
    ) {
      return true
    }
  }
  return false
}
