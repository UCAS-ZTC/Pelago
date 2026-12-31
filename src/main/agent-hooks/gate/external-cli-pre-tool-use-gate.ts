import type { IncomingMessage, ServerResponse } from 'node:http'
import { assertMatchingScreenAskId } from '../../../shared/approvals/screen-ask-id'
import type {
  ExternalCliAskLifecycleEvent,
  ExternalCliAskResolutionDecision,
  ExternalCliGateAgent,
  ExternalCliGateFailPolicy,
  UnifiedApprovalAsk
} from '../../../shared/approvals/unified-approval-ask'
import type { AgentHookSource } from '../../../shared/agent-hook-listener/transport/agent-hook-relay'
import { readAgentToolCall, type AgentToolCallOwner } from '../tool-events/agent-tool-call-reader'
import {
  AGENT_TOOL_DECISION_HEADER,
  evaluateAgentToolPluginBefore,
  notifyAgentToolPluginAfter,
  type AgentToolPluginBeforeVerdict
} from '../tool-events/agent-tool-plugin-hooks'
import {
  PELAGO_GATE_SESSION_ID_HEADER,
  resolveEffectiveHookFailPolicy,
  type HookGateSessionTokenStore
} from './hook-gate-session-tokens'
import {
  buildPendingExternalCliAsk,
  evaluateDefaultExternalCliGatePolicy,
  EXTERNAL_CLI_PRE_TOOL_USE_HOLD_BUDGET_MS,
  extractExternalCliCommandPreview,
  extractFallbackPreToolUseOwner,
  formatPreToolUseDecisionResponse,
  isMatchingPreToolUseDecisionHeader,
  isSupportedPreToolUseGateAgent,
  type ExternalCliGateApprovalRequest,
  type ExternalCliGatePolicyDecision,
  type ExternalCliGatePolicyEvaluator,
  type PreToolUseGateVerdict
} from './external-cli-pre-tool-use-policy'

export {
  EXTERNAL_CLI_PRE_TOOL_USE_HOLD_BUDGET_MS,
  formatPreToolUseDecisionResponse,
  isMatchingPreToolUseDecisionHeader,
  isReadOnlyAllowedExternalTool,
  isSupportedPreToolUseGateAgent,
  type ExternalCliGateApprovalRequest,
  type ExternalCliGatePolicyDecision,
  type ExternalCliGatePolicyEvaluator,
  type PreToolUseGateVerdict
} from './external-cli-pre-tool-use-policy'

const MAX_PENDING_EXTERNAL_CLI_ASKS = 64
const MAX_PENDING_ASKS_PER_PANE = 4

type HeldExternalCliAsk = {
  ask: UnifiedApprovalAsk
  source: ExternalCliGateAgent
  failPolicy: ExternalCliGateFailPolicy
  updatedInput?: Record<string, unknown>
  settled: boolean
  timer: ReturnType<typeof setTimeout>
  cleanupListeners: () => void
  respond: (verdict: PreToolUseGateVerdict | null) => void
}

function isRequestClosed(req: IncomingMessage, res: ServerResponse): boolean {
  // Note: in Node 16+/24, `req.destroyed` turns true once the request body finishes reading even
  // while the HTTP socket & response are still open awaiting the gate decision — never check `req.destroyed`.
  return Boolean(req.aborted || res.destroyed || res.writableEnded || res.socket?.destroyed)
}

function sendJson(res: ServerResponse, statusCode: number, body: string): void {
  res.writeHead(statusCode, { 'content-type': 'application/json' })
  res.end(body)
}

/** Coordinates blocking PreToolUse hooks for Claude/Codex/Grok with token auth, fail-closed policy & 409 anti-race. */
export class ExternalCliPreToolUseGate {
  private readonly pendingByAskId = new Map<string, HeldExternalCliAsk>()
  private readonly listeners = new Set<(event: ExternalCliAskLifecycleEvent) => void>()
  private policyEvaluator: ExternalCliGatePolicyEvaluator | null = null
  private readonly now: () => number

  constructor(options?: { now?: () => number }) {
    this.now = options?.now ?? Date.now
  }

  setPolicyEvaluator(evaluator: ExternalCliGatePolicyEvaluator | null): void {
    this.policyEvaluator = evaluator
  }

  subscribe(listener: (event: ExternalCliAskLifecycleEvent) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private emit(event: ExternalCliAskLifecycleEvent): void {
    for (const listener of this.listeners) {
      try { listener(event) } catch { /* Isolate subscriber failures from active hook gating. */ }
    }
  }

  listPendingAsks(): UnifiedApprovalAsk[] {
    return [...this.pendingByAskId.values()]
      .filter((entry) => !entry.settled)
      .map((entry) => entry.ask)
      .toSorted((a, b) => b.createdAt - a.createdAt)
  }

  getPendingAsk(askId: string): UnifiedApprovalAsk | null {
    const entry = this.pendingByAskId.get(askId)
    return entry && !entry.settled ? entry.ask : null
  }

  /** Atomically verifies `expectedScreenAskId` (409 conflict on mismatch) before resolving the held hook. */
  resolveAsk(input: {
    askId: string
    decision: ExternalCliAskResolutionDecision
    expectedScreenAskId?: string
    reason?: string
    resolvedBy?: string
  }): { ask: UnifiedApprovalAsk; decision: ExternalCliAskResolutionDecision } {
    const held = this.pendingByAskId.get(input.askId)
    if (!held || held.settled) {
      assertMatchingScreenAskId(input.expectedScreenAskId, null)
      throw new Error(`External CLI approval ask ${input.askId} is no longer pending.`)
    }
    assertMatchingScreenAskId(input.expectedScreenAskId, held.ask.screenAskId)
    held.settled = true; clearTimeout(held.timer); held.cleanupListeners(); this.pendingByAskId.delete(input.askId)
    const denyReason = input.reason?.trim() || 'Tool execution denied by owner.'
    held.respond(
      input.decision === 'allow'
        ? { kind: 'allow', ...(held.updatedInput ? { updatedInput: held.updatedInput } : {}) }
        : { kind: 'deny', reason: denyReason }
    )
    this.emit({
      kind: 'resolved', ask: held.ask, decision: input.decision, resolvedBy: input.resolvedBy ?? 'desktop',
      ...(input.decision === 'deny' ? { reason: denyReason } : {})
    })
    return { ask: held.ask, decision: input.decision }
  }

  async handlePreToolUseRequest(
    req: IncomingMessage, res: ServerResponse, source: AgentHookSource,
    body: unknown, owner: AgentToolCallOwner | null, tokenStore: HookGateSessionTokenStore
  ): Promise<boolean> {
    if (!isSupportedPreToolUseGateAgent(source) || !isMatchingPreToolUseDecisionHeader(source, req.headers[AGENT_TOOL_DECISION_HEADER])) {
      return false
    }
    const effectiveOwner = owner ?? extractFallbackPreToolUseOwner(body)
    if (!effectiveOwner) { return false }
    const auth = tokenStore.verify({ paneKey: effectiveOwner.paneKey, agent: source, headers: req.headers })
    if (!auth.ok) {
      sendJson(res, 403, JSON.stringify({ error: 'invalid_hook_session_token', reason: auth.reason }))
      return true
    }
    if (auth.binding) { tokenStore.refresh(auth.binding.paneKey) }
    const failPolicy = resolveEffectiveHookFailPolicy(req.headers, auth.binding)
    const hasGatePolicy = failPolicy === 'fail-closed' || Boolean(auth.binding)
    if (!owner && !hasGatePolicy) { return false }
    const call = readAgentToolCall(source, body, effectiveOwner)
    if (!call) {
      if (failPolicy === 'fail-closed') {
        sendJson(res, 200, formatPreToolUseDecisionResponse(source, { kind: 'deny', reason: 'Malformed PreToolUse payload rejected (fail-closed).' }))
        return true
      }
      return false
    }
    if (call.phase === 'after') {
      if (owner) { notifyAgentToolPluginAfter(call.payload) }
      res.writeHead(204); res.end(); return true
    }
    res.socket?.setTimeout(0)
    const pluginVerdict: AgentToolPluginBeforeVerdict = owner
      ? await evaluateAgentToolPluginBefore(call.payload)
      : { kind: 'allow' }
    if (pluginVerdict.kind === 'deny') {
      sendJson(res, 200, formatPreToolUseDecisionResponse(source, pluginVerdict)); return true
    }
    const effectiveInput = pluginVerdict.updatedInput ?? call.payload.input
    const headerSessionRaw = req.headers[PELAGO_GATE_SESSION_ID_HEADER]
    const headerSession = Array.isArray(headerSessionRaw) ? headerSessionRaw[0] : headerSessionRaw
    const sessionId =
      auth.binding?.sessionId ??
      (typeof headerSession === 'string' && headerSession.trim().length > 0 ? headerSession.trim() : effectiveOwner.paneKey)
    const request: ExternalCliGateApprovalRequest = {
      source, paneKey: effectiveOwner.paneKey, sessionId, worktreeId: effectiveOwner.worktreeId ?? null,
      toolName: call.payload.tool, command: extractExternalCliCommandPreview(effectiveInput),
      input: effectiveInput, binding: auth.binding, failPolicy
    }
    const policyDecision = await evaluateDefaultExternalCliGatePolicy(request, this.policyEvaluator)
    if (isRequestClosed(req, res)) { return true }
    if (policyDecision.action === 'deny') {
      sendJson(res, 200, formatPreToolUseDecisionResponse(source, { kind: 'deny', reason: policyDecision.reason })); return true
    }
    if (policyDecision.action === 'ask') {
      this.holdForApproval(req, res, { ...request, decision: policyDecision, updatedInput: pluginVerdict.updatedInput }); return true
    }
    if (pluginVerdict.updatedInput) {
      if (failPolicy === 'fail-closed') {
        this.holdForApproval(req, res, { ...request, decision: { action: 'ask', danger: true }, updatedInput: pluginVerdict.updatedInput })
        return true
      }
      if (source === 'claude') {
        sendJson(res, 200, formatPreToolUseDecisionResponse(source, { kind: 'update', updatedInput: pluginVerdict.updatedInput }))
        return true
      }
      res.writeHead(204); res.end(); return true
    }
    if (failPolicy === 'fail-closed') {
      sendJson(res, 200, formatPreToolUseDecisionResponse(source, { kind: 'allow' }))
      return true
    }
    res.writeHead(204); res.end(); return true
  }

  private countPendingForPane(paneKey: string): number {
    let count = 0
    for (const entry of this.pendingByAskId.values()) {
      if (!entry.settled && entry.ask.paneKey === paneKey) { count += 1 }
    }
    return count
  }

  private holdForApproval(
    req: IncomingMessage, res: ServerResponse,
    ctx: ExternalCliGateApprovalRequest & {
      decision: Extract<ExternalCliGatePolicyDecision, { action: 'ask' }>
      updatedInput?: Record<string, unknown>
    }
  ): void {
    if (isRequestClosed(req, res)) { return }
    if (this.pendingByAskId.size >= MAX_PENDING_EXTERNAL_CLI_ASKS || this.countPendingForPane(ctx.paneKey) >= MAX_PENDING_ASKS_PER_PANE) {
      if (ctx.failPolicy === 'fail-closed') {
        sendJson(res, 200, formatPreToolUseDecisionResponse(ctx.source, { kind: 'deny', reason: 'Too many concurrent pending approvals (fail-closed).' }))
        return
      }
      res.writeHead(204); res.end(); return
    }
    const budgetMs = Math.max(1_000, ctx.decision.budgetMs ?? EXTERNAL_CLI_PRE_TOOL_USE_HOLD_BUDGET_MS)
    const ask = buildPendingExternalCliAsk(ctx, this.now(), budgetMs)
    const writeResponse = (verdict: PreToolUseGateVerdict | null): void => {
      if (res.writableEnded || res.destroyed) { return }
      if (!verdict) { res.writeHead(204); res.end(); return }
      sendJson(res, 200, formatPreToolUseDecisionResponse(ctx.source, verdict))
    }
    const onDisconnect = (): void => {
      if (!res.writableFinished) { expire('disconnect') }
    }
    const socket = req.socket
    const cleanupListeners = (): void => {
      res.off('close', onDisconnect); req.off('aborted', onDisconnect); socket?.off('close', onDisconnect)
    }
    const expire = (why: 'timeout' | 'disconnect' | 'shutdown'): void => {
      const current = this.pendingByAskId.get(ask.askId)
      if (!current || current.settled) { return }
      this.settleHeldAsk(ask.askId, current, why)
    }
    req.setTimeout(budgetMs + 5_000, () => req.destroy())
    const timer = setTimeout(() => expire('timeout'), budgetMs)
    timer.unref?.()
    res.once('close', onDisconnect); req.once('aborted', onDisconnect); socket?.once('close', onDisconnect)
    this.pendingByAskId.set(ask.askId, {
      ask, source: ctx.source, failPolicy: ctx.failPolicy,
      ...(ctx.updatedInput ? { updatedInput: ctx.updatedInput } : {}),
      settled: false, timer, cleanupListeners, respond: writeResponse
    })
    this.emit({ kind: 'opened', ask })
  }

  cancelAsksForPane(paneKey: string, why: 'disconnect' | 'shutdown' = 'disconnect'): void {
    const target = paneKey.trim()
    for (const [askId, held] of this.pendingByAskId.entries()) {
      if (!held.settled && held.ask.paneKey === target) { this.settleHeldAsk(askId, held, why) }
    }
  }

  private settleHeldAsk(askId: string, held: HeldExternalCliAsk, why: 'timeout' | 'disconnect' | 'shutdown'): void {
    held.settled = true; clearTimeout(held.timer); held.cleanupListeners(); this.pendingByAskId.delete(askId)
    if (held.failPolicy === 'fail-closed') {
      held.respond({ kind: 'deny', reason: `Approval timed out or interrupted (${why}; fail-closed).` })
      this.emit({ kind: 'expired', ask: held.ask, outcome: 'denied_fail_closed', why })
    } else {
      held.respond(null)
      this.emit({ kind: 'expired', ask: held.ask, outcome: 'allowed_fail_open', why })
    }
  }

  drain(): void {
    for (const [askId, held] of this.pendingByAskId.entries()) {
      if (!held.settled) { this.settleHeldAsk(askId, held, 'shutdown') }
    }
  }
}
