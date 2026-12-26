// Per-session in-memory tool permission allowlist for external ACP agents (W0-05).
import type {
  RequestPermissionRequest,
  RequestPermissionResponse
} from '../generated/acp-protocol.generated'
import { downgradeAcpAllowAlwaysResponse } from '../protocol/acp-permission-requests'

function readNestedString(obj: unknown, ...keys: string[]): string | null {
  let cursor: unknown = obj
  for (const key of keys) {
    if (!cursor || typeof cursor !== 'object' || !(key in cursor)) {
      return null
    }
    cursor = (cursor as Record<string, unknown>)[key]
  }
  return typeof cursor === 'string' && cursor.trim().length > 0 ? cursor.trim() : null
}

/**
 * Derives a stable, tool-scoped key for an external ACP permission request so "Allow for this session"
 * auto-approves subsequent matching requests within the same Pelago session without granting unrelated tools.
 */
export function deriveAcpPermissionGrantKey(request: RequestPermissionRequest): string {
  const toolCall = request.toolCall as Record<string, unknown>
  const explicitName =
    readNestedString(toolCall, 'name') ??
    readNestedString(toolCall, '_meta', 'goose', 'toolCall', 'toolName') ??
    readNestedString(toolCall, '_meta', 'toolName')
  const kind = readNestedString(toolCall, 'kind')
  if (explicitName) {
    return `acp:tool:${explicitName.toLowerCase()}${kind ? `:${kind.toLowerCase()}` : ''}`
  }
  if (kind) {
    return `acp:kind:${kind.toLowerCase()}`
  }
  const title = readNestedString(toolCall, 'title')
  if (title) {
    return `acp:title:${title.toLowerCase().slice(0, 80)}`
  }
  return 'acp:default'
}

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
    return this.allowedKeys.has(deriveAcpPermissionGrantKey(request))
  }

  /**
   * Intercepts a user's reply to an ACP permission prompt: if `allow_always` was chosen, records the
   * permission in this session's in-memory allowlist and returns an `allow_once` wire reply upstream.
   */
  recordAndSanitizeReply(
    request: RequestPermissionRequest,
    response: RequestPermissionResponse
  ): { response: RequestPermissionResponse; recordedGrantKey: string | null } {
    if (!isAcpAllowAlwaysSelected(request, response)) {
      return { response, recordedGrantKey: null }
    }
    const key = deriveAcpPermissionGrantKey(request)
    this.allowedKeys.add(key)
    const downgraded = downgradeAcpAllowAlwaysResponse(request, response)
    return { response: downgraded.response, recordedGrantKey: key }
  }

  /** Returns an immediate `allow_once` reply when a matching tool was already allowed in this session. */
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
