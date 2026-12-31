import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { IncomingHttpHeaders } from 'node:http'
import type {
  ExternalCliGateAgent,
  ExternalCliGateFailPolicy
} from '../../../shared/approvals/unified-approval-ask'
import type { AgentHookSource } from '../../../shared/agent-hook-listener/transport/agent-hook-relay'
import { PELAGO_SCRUB_SAFE_GATE_ENV } from '../../../shared/agent-hook-listener/transport/agent-hook-scrub-safe-env'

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
  private readonly ttlByPaneKey = new Map<string, number>()
  private readonly now: () => number

  constructor(options?: { now?: () => number }) {
    this.now = options?.now ?? Date.now
  }

  private pruneExpired(): void {
    const now = this.now()
    for (const [paneKey, binding] of this.byPaneKey.entries()) {
      if (now >= binding.expiresAt) {
        this.byPaneKey.delete(paneKey)
        this.ttlByPaneKey.delete(paneKey)
      }
    }
    while (this.byPaneKey.size >= MAX_HOOK_GATE_SESSION_BINDINGS) {
      const oldestKey = this.byPaneKey.keys().next().value
      if (oldestKey === undefined) {
        break
      }
      this.byPaneKey.delete(oldestKey)
      this.ttlByPaneKey.delete(oldestKey)
    }
  }

  issue(registration: HookGateSessionRegistration): HookGateSessionBinding {
    this.pruneExpired()
    const issuedAt = this.now()
    const paneKey = registration.paneKey.trim()
    // Live PTY envs cannot rotate their gate token, so bindings live until revoked unless an explicit TTL is set.
    let expiresAt = Number.POSITIVE_INFINITY
    if (registration.ttlMs !== undefined) {
      const ttlMs = Math.min(Math.max(registration.ttlMs, 1_000), MAX_HOOK_GATE_SESSION_TOKEN_TTL_MS)
      expiresAt = issuedAt + ttlMs
      this.ttlByPaneKey.set(paneKey, ttlMs)
    } else {
      this.ttlByPaneKey.delete(paneKey)
    }
    const governed = registration.governed === true
    const readOnly = registration.readOnly === true
    const failPolicy: ExternalCliGateFailPolicy =
      governed || readOnly || registration.failPolicy === 'fail-closed'
        ? 'fail-closed'
        : 'fail-open'
    const binding: HookGateSessionBinding = {
      token: randomBytes(24).toString('base64url'),
      paneKey,
      sessionId: registration.sessionId.trim(),
      agent: registration.agent,
      failPolicy,
      governed,
      readOnly,
      ...(registration.botId ? { botId: registration.botId } : {}),
      ...(registration.botName ? { botName: registration.botName } : {}),
      issuedAt,
      expiresAt
    }
    this.byPaneKey.set(binding.paneKey, binding)
    return binding
  }

  refresh(paneKey: string, ttlMs?: number): HookGateSessionBinding | null {
    const existing = this.byPaneKey.get(paneKey.trim())
    if (!existing) {
      return null
    }
    const now = this.now()
    if (now >= existing.expiresAt) {
      this.byPaneKey.delete(existing.paneKey)
      this.ttlByPaneKey.delete(existing.paneKey)
      return null
    }
    if (ttlMs === undefined && !Number.isFinite(existing.expiresAt)) {
      return existing
    }
    const effectiveTtl = ttlMs ?? this.ttlByPaneKey.get(existing.paneKey) ?? DEFAULT_HOOK_GATE_SESSION_TOKEN_TTL_MS
    const clampedTtl = Math.min(Math.max(effectiveTtl, 1_000), MAX_HOOK_GATE_SESSION_TOKEN_TTL_MS)
    this.ttlByPaneKey.set(existing.paneKey, clampedTtl)
    const refreshed: HookGateSessionBinding = { ...existing, expiresAt: now + clampedTtl }
    this.byPaneKey.set(existing.paneKey, refreshed)
    return refreshed
  }

  movePaneKey(
    fromPaneKey: string,
    toPaneKey: string,
    options?: { overwriteExisting?: boolean }
  ): boolean {
    const from = fromPaneKey.trim()
    const to = toPaneKey.trim()
    if (!from || !to || from === to) {
      return false
    }
    const existing = this.byPaneKey.get(from)
    if (!existing) {
      return false
    }
    if (this.now() >= existing.expiresAt) {
      this.byPaneKey.delete(from)
      this.ttlByPaneKey.delete(from)
      return false
    }
    if (options?.overwriteExisting === false && this.byPaneKey.has(to)) {
      return false
    }
    const ttl = this.ttlByPaneKey.get(from)
    this.byPaneKey.delete(from)
    this.ttlByPaneKey.delete(from)
    this.byPaneKey.set(to, { ...existing, paneKey: to })
    if (ttl !== undefined) {
      this.ttlByPaneKey.set(to, ttl)
    }
    return true
  }

  getForPane(paneKey: string): HookGateSessionBinding | null {
    const existing = this.byPaneKey.get(paneKey.trim())
    if (!existing) {
      return null
    }
    if (this.now() >= existing.expiresAt) {
      this.byPaneKey.delete(existing.paneKey)
      this.ttlByPaneKey.delete(existing.paneKey)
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
    const key = paneKey.trim()
    this.byPaneKey.delete(key)
    this.ttlByPaneKey.delete(key)
  }

  revokeSession(sessionId: string): void {
    const target = sessionId.trim()
    for (const [paneKey, binding] of this.byPaneKey.entries()) {
      if (binding.sessionId === target) {
        this.byPaneKey.delete(paneKey)
        this.ttlByPaneKey.delete(paneKey)
      }
    }
  }

  clear(): void {
    this.byPaneKey.clear()
    this.ttlByPaneKey.clear()
  }
}

export {
  rejectInvalidHookGateSession,
  respondToMalformedHookBody,
  verifyHookGateSessionTokenForEnvelope
} from './hook-gate-envelope-auth'
