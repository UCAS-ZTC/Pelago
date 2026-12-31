// Shared structured RPC error-code detector for older hosts missing newer Briefing Home methods.
import { hasRuntimeRpcErrorCode, RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'

/**
 * Returns true ONLY when the host returned a structured method-not-found RPC error code
 * (`method_not_found` / `-32601`). Ordinary errors containing prose like "not found" or
 * "not supported" return false so genuine failures never render as empty states.
 */
export function isUnsupportedBriefingRpcMethodError(error: unknown): boolean {
  if (
    hasRuntimeRpcErrorCode(error, 'method_not_found') ||
    hasRuntimeRpcErrorCode(error, 'METHOD_NOT_FOUND')
  ) {
    return true
  }
  if (error instanceof RuntimeRpcCallError) {
    const code = error.code.toLowerCase()
    if (code === 'method_not_found' || code === '-32601') {
      return true
    }
  }
  if (typeof error === 'object' && error !== null) {
    const rec = error as { code?: unknown; data?: { code?: unknown } }
    const rawCode = rec.code ?? rec.data?.code
    if (rawCode === -32601) {
      return true
    }
    if (typeof rawCode === 'string') {
      const lowered = rawCode.toLowerCase()
      if (lowered === 'method_not_found' || lowered === '-32601') {
        return true
      }
    }
  }
  return false
}
