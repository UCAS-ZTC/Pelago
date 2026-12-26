// Per-session in-memory tool permission allowlist for external ACP agents (W0-05).
import type {
  RequestPermissionRequest,
  RequestPermissionResponse
} from '../generated/acp-protocol.generated'
import { downgradeAcpAllowAlwaysResponse } from '../protocol/acp-permission-requests'
import { deriveAcpPermissionGrantKey } from './acp-permission-grant-key'

export { deriveAcpPermissionGrantKey }

export function isAcpAllowAlwaysSelected(
  request: RequestPermissionRequest,
  response: RequestPermissionResponse
): boolean {
  if (response.outcome.outcome !== 'selected') {
    return false
  }
  return request.options.some(
    (option) => option.optionId === response.outcome.optionId && option.kind === 'allow_always'
  )
}

/**
 * Holds session-scoped external ACP tool approvals strictly in Pelago process memory so external CLIs
 * only ever receive `allow_once` upstream and never persist global rules to disk.
 */
export class AcpSessionPermissionAllowlist {
  private readonly allowedKeys = new Set<string>()

  get size(): number {
    return this.allowedKeys.size
  }

  has(request: RequestPermissionRequest): boolean {
    const key = deriveAcpPermissionGrantKey(request)
    return key !== null && this.allowedKeys.has(key)
  }

  /**
   * Intercepts a user's reply to an ACP permission prompt: if `allow_always` was chosen, downgrades
   * the upstream wire reply to `allow_once` (or fails closed to `cancelled` if unavailable) and
   * records a strictly scoped in-memory grant ONLY when `deriveAcpPermissionGrantKey` succeeds.
   */
  recordAndSanitizeReply(
    request: RequestPermissionRequest,
    response: RequestPermissionResponse
  ): { response: RequestPermissionResponse; recordedGrantKey: string | null } {
    if (!isAcpAllowAlwaysSelected(request, response)) {
      return { response, recordedGrantKey: null }
    }
    const downgraded = downgradeAcpAllowAlwaysResponse(request, response)
    if (!downgraded.downgradedFromAllowAlways) {
      return { response: downgraded.response, recordedGrantKey: null }
    }
    const key = deriveAcpPermissionGrantKey(request)
    if (key !== null) {
      this.allowedKeys.add(key)
    }
    return { response: downgraded.response, recordedGrantKey: key }
  }

  /** Returns an immediate `allow_once` reply when a matching scoped tool was already allowed in this session. */
  matchAutoApprove(request: RequestPermissionRequest): RequestPermissionResponse | null {
    if (!this.has(request)) {
      return null
    }
    const allowOnce = request.options.find((option) => option.kind === 'allow_once')
    if (!allowOnce) {
      return null
    }
    return { outcome: { outcome: 'selected', optionId: allowOnce.optionId } }
  }

  revokeAll(): number {
    const count = this.allowedKeys.size
    this.allowedKeys.clear()
    return count
  }
}
