import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { IncomingHttpHeaders } from 'node:http'
import type {
  ExternalCliGateAgent,
  ExternalCliGateFailPolicy
} from '../../../shared/approvals/unified-approval-ask'
import type { AgentHookSource } from '../../../shared/agent-hook-listener/transport/agent-hook-relay'
import { PELAGO_SCRUB_SAFE_GATE_ENV } from '../../../shared/agent-hook-listener/transport/agent-hook-scrub-safe-env'
import { AGENT_TOOL_DECISION_HEADER } from '../tool-events/agent-tool-plugin-hooks'

export const PELAGO_GATE_SESSION_TOKEN_HEADER = 'x-orca-hook-session-token'
export const PELAGO_GATE_FAIL_POLICY_HEADER = 'x-orca-hook-fail-policy'
export const PELAGO_GATE_SESSION_ID_HEADER = 'x-orca-hook-session-id'

export const DEFAULT_HOOK_GATE_SESSION_TOKEN_TTL_MS = 2 * 60 * 60_000
const MAX_HOOK_GATE_SESSION_TOKEN_TTL_MS = 24 * 60 * 60_000
const MAX_HOOK_GATE_SESSION_BINDINGS = 4096

export type HookGateBoundAgent = ExternalCliGateAgent | 'any'

export type HookGateSessionRegistration = {
  paneKey: string
  sessionId: string
  agent: HookGateBoundAgent
  failPolicy?: ExternalCliGateFailPolicy
  /** Company Mode governed employees always fail-closed when Pelago is unreachable. */
  governed?: boolean
  /** Read-only employees always fail-closed and refuse mutating tools. */
  readOnly?: boolean
  botId?: string
  botName?: string
  ttlMs?: number
}

export type HookGateSessionBinding = {
  token: string
  paneKey: string
  sessionId: string
  agent: HookGateBoundAgent
  failPolicy: ExternalCliGateFailPolicy
  governed: boolean
  readOnly: boolean
  botId?: string
  botName?: string
  issuedAt: number
  expiresAt: number
}

export type HookGateSessionVerifyFailureReason =
  | 'session_token_missing'
  | 'session_token_mismatch'
  | 'session_token_expired'
  | 'session_token_unknown'
  | 'session_agent_mismatch'
  | 'session_id_mismatch'

export type HookGateSessionVerifyResult =
  | { ok: true; binding: HookGateSessionBinding | null }
  | {
      ok: false
      reason: HookGateSessionVerifyFailureReason
      binding: HookGateSessionBinding | null
    }

function constantTimeEquals(actual: string, expected: string): boolean {
  const a = Buffer.from(actual, 'utf8')
  const b = Buffer.from(expected, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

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

/**
 * Resolves the effective failure policy for a PreToolUse hook gate request.
 * Company Mode governed and read-only employee sessions ALWAYS enforce fail-closed.
 */
export function resolveEffectiveHookFailPolicy(
  headers: IncomingHttpHeaders,
  binding: HookGateSessionBinding | null
): ExternalCliGateFailPolicy {
  if (binding && (binding.governed || binding.readOnly || binding.failPolicy === 'fail-closed')) {
    return 'fail-closed'
  }
  const declared = readSingleHeader(headers, PELAGO_GATE_FAIL_POLICY_HEADER)?.toLowerCase()
  return declared === 'fail-closed' ? 'fail-closed' : 'fail-open'
}

/** Builds PTY environment variables carrying the short-lived per-session gate token and failure policy. */
export function buildHookGatePtyEnv(binding: HookGateSessionBinding): Record<string, string> {
  return {
    PELAGO_HOOK_GATE_TOKEN: binding.token,
    [PELAGO_SCRUB_SAFE_GATE_ENV]: binding.token,
    PELAGO_HOOK_FAIL_POLICY: binding.failPolicy,
    PELAGO_HOOK_SESSION_ID: binding.sessionId,
    ...(binding.governed ? { PELAGO_COMPANY_GOVERNED: '1' } : {}),
    ...(binding.readOnly ? { PELAGO_EMPLOYEE_READONLY: '1' } : {})
  }
}

/**
 * Per-session short-lived loopback token registry binding each managed external CLI pane
 * to a CSPRNG secret token, agent, sessionId, and explicit fail-open/fail-closed governance policy.
 */
export class HookGateSessionTokenStore {
  private readonly byPaneKey = new Map<string, HookGateSessionBinding>()
  private readonly now: () => number

  constructor(options?: { now?: () => number }) {
    this.now = options?.now ?? Date.now
  }

  private pruneExpired(): void {
    const now = this.now()
    for (const [paneKey, binding] of this.byPaneKey.entries()) {
      if (now >= binding.expiresAt) {
        this.byPaneKey.delete(paneKey)
      }
    }
    while (this.byPaneKey.size >= MAX_HOOK_GATE_SESSION_BINDINGS) {
      const oldestKey = this.byPaneKey.keys().next().value
      if (oldestKey === undefined) {
        break
      }
      this.byPaneKey.delete(oldestKey)
    }
  }

  issue(registration: HookGateSessionRegistration): HookGateSessionBinding {
    this.pruneExpired()
    const issuedAt = this.now()
    const rawTtl = registration.ttlMs ?? DEFAULT_HOOK_GATE_SESSION_TOKEN_TTL_MS
    const ttlMs = Math.min(Math.max(rawTtl, 1_000), MAX_HOOK_GATE_SESSION_TOKEN_TTL_MS)
    const governed = registration.governed === true
    const readOnly = registration.readOnly === true
    const failPolicy: ExternalCliGateFailPolicy =
      governed || readOnly || registration.failPolicy === 'fail-closed'
        ? 'fail-closed'
        : 'fail-open'
    const binding: HookGateSessionBinding = {
      token: randomBytes(24).toString('base64url'),
      paneKey: registration.paneKey.trim(),
      sessionId: registration.sessionId.trim(),
      agent: registration.agent,
      failPolicy,
      governed,
      readOnly,
      ...(registration.botId ? { botId: registration.botId } : {}),
      ...(registration.botName ? { botName: registration.botName } : {}),
      issuedAt,
      expiresAt: issuedAt + ttlMs
    }
    this.byPaneKey.set(binding.paneKey, binding)
    return binding
  }

  refresh(paneKey: string, ttlMs = DEFAULT_HOOK_GATE_SESSION_TOKEN_TTL_MS): HookGateSessionBinding | null {
    const existing = this.byPaneKey.get(paneKey.trim())
    if (!existing) {
      return null
    }
    const now = this.now()
    if (now >= existing.expiresAt) {
      this.byPaneKey.delete(existing.paneKey)
      return null
    }
    const clampedTtl = Math.min(Math.max(ttlMs, 1_000), MAX_HOOK_GATE_SESSION_TOKEN_TTL_MS)
    const refreshed: HookGateSessionBinding = { ...existing, expiresAt: now + clampedTtl }
    this.byPaneKey.set(existing.paneKey, refreshed)
    return refreshed
  }

  getForPane(paneKey: string): HookGateSessionBinding | null {
    const existing = this.byPaneKey.get(paneKey.trim())
    if (!existing) {
      return null
    }
    if (this.now() >= existing.expiresAt) {
      this.byPaneKey.delete(existing.paneKey)
      return null
    }
    return existing
  }

  verify(input: {
    paneKey: string
    agent?: AgentHookSource
    headers: IncomingHttpHeaders
  }): HookGateSessionVerifyResult {
    const key = input.paneKey.trim()
    const presentedToken = readSingleHeader(input.headers, PELAGO_GATE_SESSION_TOKEN_HEADER)
    const presentedSessionId = readSingleHeader(input.headers, PELAGO_GATE_SESSION_ID_HEADER)
    const binding = this.byPaneKey.get(key) ?? null
    if (!binding) {
      if (presentedToken !== undefined) {
        return { ok: false, reason: 'session_token_unknown', binding: null }
      }
      return { ok: true, binding: null }
    }
    if (this.now() >= binding.expiresAt) {
      return { ok: false, reason: 'session_token_expired', binding }
    }
    if (!presentedToken) {
      return { ok: false, reason: 'session_token_missing', binding }
    }
    if (!constantTimeEquals(presentedToken, binding.token)) {
      return { ok: false, reason: 'session_token_mismatch', binding }
    }
    if (input.agent !== undefined && binding.agent !== 'any' && binding.agent !== input.agent) {
      return { ok: false, reason: 'session_agent_mismatch', binding }
    }
    if (
      presentedSessionId !== undefined &&
      binding.sessionId.length > 0 &&
      !constantTimeEquals(presentedSessionId, binding.sessionId)
    ) {
      return { ok: false, reason: 'session_id_mismatch', binding }
    }
    return { ok: true, binding }
  }

  revoke(paneKey: string): void {
    this.byPaneKey.delete(paneKey.trim())
  }

  revokeSession(sessionId: string): void {
    const target = sessionId.trim()
    for (const [paneKey, binding] of this.byPaneKey.entries()) {
      if (binding.sessionId === target) {
        this.byPaneKey.delete(paneKey)
      }
    }
  }

  clear(): void {
    this.byPaneKey.clear()
  }
}

/** Verifies per-session loopback token binding for a normalized hook envelope before state ingestion. */
export function verifyHookGateSessionTokenForEnvelope(
  body: unknown,
  headers: IncomingHttpHeaders,
  tokenStore: HookGateSessionTokenStore,
  source?: AgentHookSource
): HookGateSessionVerifyResult {
  const presented = readSingleHeader(headers, PELAGO_GATE_SESSION_TOKEN_HEADER)
  const hasDecision = readSingleHeader(headers, AGENT_TOOL_DECISION_HEADER) !== undefined
  const isPreToolUse = isPreToolUseEnvelope(body)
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
  // Non-blocking lifecycle status events (e.g. packaged Windows orca-agent-hook.exe Stop/PostToolUse)
  // authenticate with X-Orca-Agent-Hook-Token and carry no decision/gate-token headers;
  // PreToolUse, decision hooks, and any request carrying a gate token MUST strictly verify.
  if (presented === undefined && !hasDecision && !isPreToolUse) {
    return { ok: true, binding: null }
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
