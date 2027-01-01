// Envelope-level PreToolUse gate token verification and HTTP 403/400 response helpers.
import type { IncomingHttpHeaders } from 'node:http'
import type { AgentHookSource } from '../../../shared/agent-hook-listener/transport/agent-hook-relay'
import {
  AGENT_TOOL_DECISION_HEADER,
  CLAUDE_PRE_TOOL_USE_DECISION
} from '../tool-events/agent-tool-plugin-hooks'
import {
  PELAGO_GATE_FAIL_POLICY_HEADER,
  PELAGO_GATE_SESSION_TOKEN_HEADER,
  type HookGateSessionTokenStore,
  type HookGateSessionVerifyResult
} from './hook-gate-session-tokens'

const PRE_TOOL_USE_DECISION_PROTOCOLS = new Set<string>([
  CLAUDE_PRE_TOOL_USE_DECISION,
  'codex-pre-tool-use-v1',
  'grok-pre-tool-use-v1'
])

function readSingleHeader(headers: IncomingHttpHeaders, name: string): string | undefined {
  const value = headers[name.toLowerCase()]
  const raw = Array.isArray(value) ? value[0] : value
  const trimmed = typeof raw === 'string' ? raw.trim() : ''
  return trimmed.length > 0 ? trimmed : undefined
}

function isPreToolUseEnvelope(body: unknown): boolean {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return false
  }
  const rec = body as Record<string, unknown>
  if (rec.hookEventName === 'PreToolUse' || rec.hook_event_name === 'PreToolUse') {
    return true
  }
  const rawPayload = rec.payload
  if (rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload)) {
    const p = rawPayload as Record<string, unknown>
    return p.hook_event_name === 'PreToolUse' || p.hookEventName === 'PreToolUse'
  }
  if (typeof rawPayload === 'string' && rawPayload.includes('PreToolUse')) {
    try {
      const parsed: unknown = JSON.parse(rawPayload)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const p = parsed as Record<string, unknown>
        return p.hook_event_name === 'PreToolUse' || p.hookEventName === 'PreToolUse'
      }
    } catch {
      return false
    }
  }
  return false
}

/** Verifies per-session loopback token binding for blocking PreToolUse hooks before state ingestion. */
export function verifyHookGateSessionTokenForEnvelope(
  body: unknown,
  headers: IncomingHttpHeaders,
  tokenStore: HookGateSessionTokenStore,
  source?: AgentHookSource
): HookGateSessionVerifyResult {
  const decisionHeader = readSingleHeader(headers, AGENT_TOOL_DECISION_HEADER)
  const isPreToolUseDecision =
    decisionHeader !== undefined && PRE_TOOL_USE_DECISION_PROTOCOLS.has(decisionHeader)
  const isPreToolUse = isPreToolUseEnvelope(body)
  // Non-blocking lifecycle status events already authenticated with X-Orca-Agent-Hook-Token
  // and never grant or deny tool execution, so stale/switched gate tokens must not break status.
  if (!isPreToolUseDecision && !isPreToolUse) {
    return { ok: true, binding: null }
  }
  const presented = readSingleHeader(headers, PELAGO_GATE_SESSION_TOKEN_HEADER)
  const paneKey =
    body && typeof body === 'object' && !Array.isArray(body) && 'paneKey' in body
      ? typeof (body as { paneKey?: unknown }).paneKey === 'string'
        ? (body as { paneKey: string }).paneKey.trim()
        : ''
      : ''
  if (!paneKey) {
    return presented !== undefined
      ? { ok: false, reason: 'session_token_unknown', binding: null }
      : { ok: true, binding: null }
  }
  const result = tokenStore.verify({ paneKey, ...(source ? { agent: source } : {}), headers })
  if (result.ok && result.binding) {
    tokenStore.refresh(result.binding.paneKey)
  }
  return result
}

/** Ends the HTTP response with 403 when a hook envelope fails per-session token verification. */
export function rejectInvalidHookGateSession(
  body: unknown,
  headers: IncomingHttpHeaders,
  res: { writeHead: (code: number, headers?: Record<string, string>) => unknown; end: (data?: string) => unknown },
  tokenStore: HookGateSessionTokenStore,
  source?: AgentHookSource
): boolean {
  const auth = verifyHookGateSessionTokenForEnvelope(body, headers, tokenStore, source)
  if (auth.ok) {
    return false
  }
  res.writeHead(403, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ error: 'invalid_hook_session_token', reason: auth.reason }))
  return true
}

/** Responds 400 block JSON for malformed governed fail-closed hooks, or 204 fail-open for ordinary hooks. */
export function respondToMalformedHookBody(
  headers: IncomingHttpHeaders,
  res: { writeHead: (code: number, headers?: Record<string, string>) => unknown; end: (data?: string) => unknown }
): void {
  if (readSingleHeader(headers, PELAGO_GATE_FAIL_POLICY_HEADER)?.toLowerCase() === 'fail-closed') {
    res.writeHead(400, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ decision: 'block', reason: 'Malformed hook request (fail-closed).' }))
    return
  }
  res.writeHead(204)
  res.end()
}
