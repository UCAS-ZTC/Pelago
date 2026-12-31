import { randomUUID } from 'node:crypto'
import { computeScreenAskIdForExternalCliGate } from '../../../shared/approvals/screen-ask-id'
import type {
  ExternalCliGateAgent,
  ExternalCliGateFailPolicy,
  UnifiedApprovalAsk
} from '../../../shared/approvals/unified-approval-ask'
import type { AgentHookSource } from '../../../shared/agent-hook-listener/transport/agent-hook-relay'
import type { AgentToolCallOwner } from '../tool-events/agent-tool-call-reader'
import type { HookGateSessionBinding } from './hook-gate-session-tokens'
import { PRE_TOOL_USE_DECISION_PROTOCOL_BY_AGENT } from './windows-pre-tool-use-gate-script'

export const EXTERNAL_CLI_PRE_TOOL_USE_HOLD_BUDGET_MS = 120_000

const READ_ONLY_SAFE_EXTERNAL_TOOLS = new Set([
  'Read',
  'Grep',
  'Glob',
  'LS',
  'WebSearch',
  'WebFetch',
  'AskUserQuestion',
  'TodoWrite',
  'TaskList',
  'TaskGet',
  'ToolSearch',
  'EnterPlanMode',
  'ExitPlanMode',
  'read_file',
  'hashline_read',
  'grep',
  'hashline_grep',
  'list_dir',
  'skill',
  'Skill',
  'web_search',
  'web_fetch',
  'todo_write',
  'update_plan',
  'ask_user_question',
  'search_tool',
  'enter_plan_mode',
  'exit_plan_mode'
])

export type PreToolUseGateVerdict =
  | { kind: 'allow'; updatedInput?: Record<string, unknown> }
  | { kind: 'update'; updatedInput: Record<string, unknown> }
  | { kind: 'deny'; reason: string }

export type ExternalCliGateApprovalRequest = {
  source: ExternalCliGateAgent
  paneKey: string
  sessionId: string
  worktreeId: string | null
  toolName: string
  command: string | null
  input: unknown
  binding: HookGateSessionBinding | null
  failPolicy: ExternalCliGateFailPolicy
}

export type ExternalCliGatePolicyDecision =
  | { action: 'allow' }
  | { action: 'deny'; reason: string }
  | { action: 'ask'; title?: string; detail?: string | null; danger?: boolean; budgetMs?: number }

export type ExternalCliGatePolicyEvaluator = (
  request: ExternalCliGateApprovalRequest
) => ExternalCliGatePolicyDecision | Promise<ExternalCliGatePolicyDecision>

export function isSupportedPreToolUseGateAgent(
  source: AgentHookSource
): source is ExternalCliGateAgent {
  return source === 'claude' || source === 'codex' || source === 'grok'
}

export function isMatchingPreToolUseDecisionHeader(
  source: ExternalCliGateAgent,
  headerValue: string | string[] | undefined
): boolean {
  const actual = Array.isArray(headerValue) ? headerValue[0] : headerValue
  return actual === PRE_TOOL_USE_DECISION_PROTOCOL_BY_AGENT[source]
}

/** Derives a fallback owner from an authenticated PreToolUse envelope when status normalization skips it. */
export function extractFallbackPreToolUseOwner(body: unknown): AgentToolCallOwner | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return null
  }
  const rec = body as Record<string, unknown>
  const paneKey = typeof rec.paneKey === 'string' ? rec.paneKey.trim() : ''
  if (!paneKey) {
    return null
  }
  const worktreeId =
    typeof rec.worktreeId === 'string' && rec.worktreeId.trim() ? rec.worktreeId.trim() : undefined
  let hookEventName =
    typeof rec.hookEventName === 'string' && rec.hookEventName.trim()
      ? rec.hookEventName.trim()
      : typeof rec.hook_event_name === 'string' && rec.hook_event_name.trim()
        ? rec.hook_event_name.trim()
        : ''
  if (!hookEventName) {
    const rawPayload = rec.payload
    let payloadRec: Record<string, unknown> | null = null
    if (rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload)) {
      payloadRec = rawPayload as Record<string, unknown>
    } else if (typeof rawPayload === 'string') {
      try {
        const parsed: unknown = JSON.parse(rawPayload)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          payloadRec = parsed as Record<string, unknown>
        }
      } catch {
        payloadRec = null
      }
    }
    const candidate = payloadRec?.hook_event_name ?? payloadRec?.hookEventName
    if (typeof candidate === 'string' && candidate.trim()) {
      hookEventName = candidate.trim()
    }
  }
  return {
    paneKey,
    ...(worktreeId ? { worktreeId } : {}),
    hookEventName: hookEventName || 'PreToolUse'
  }
}

export function isReadOnlyAllowedExternalTool(toolName: string): boolean {
  return READ_ONLY_SAFE_EXTERNAL_TOOLS.has(toolName.trim())
}

/** Formats an allow/deny/updatedInput decision into the wire JSON expected by Claude/Codex/Grok. */
export function formatPreToolUseDecisionResponse(
  source: ExternalCliGateAgent,
  verdict: PreToolUseGateVerdict
): string {
  if (verdict.kind === 'deny') {
    const hookSpecificOutput = {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: verdict.reason
    }
    return source === 'claude'
      ? JSON.stringify({ hookSpecificOutput })
      : JSON.stringify({ decision: 'block', reason: verdict.reason, hookSpecificOutput })
  }
  if (verdict.kind === 'update') {
    return JSON.stringify({
      hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: verdict.updatedInput }
    })
  }
  const hookSpecificOutput = verdict.updatedInput
    ? { hookEventName: 'PreToolUse', permissionDecision: 'allow', updatedInput: verdict.updatedInput }
    : { hookEventName: 'PreToolUse', permissionDecision: 'allow' }
  return source === 'claude'
    ? JSON.stringify({ hookSpecificOutput })
    : JSON.stringify({ decision: 'allow', hookSpecificOutput })
}

export function extractExternalCliCommandPreview(input: unknown): string | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return typeof input === 'string' && input.trim().length > 0 ? input.trim() : null
  }
  const rec = input as Record<string, unknown>
  for (const key of ['command', 'cmd', 'script', 'file_path', 'path', 'url']) {
    const value = rec[key]
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim()
    }
    if (Array.isArray(value) && value.every((part) => typeof part === 'string')) {
      return value.join(' ').trim() || null
    }
  }
  return null
}

export function formatExternalCliArgsPreview(input: unknown): string | null {
  if (input === null || input === undefined) {
    return null
  }
  try {
    const text = typeof input === 'string' ? input : JSON.stringify(input)
    return text.length > 800 ? `${text.slice(0, 800)}...` : text
  } catch {
    return null
  }
}

export function evaluateDefaultExternalCliGatePolicy(
  request: ExternalCliGateApprovalRequest,
  customEvaluator: ExternalCliGatePolicyEvaluator | null
): ExternalCliGatePolicyDecision | Promise<ExternalCliGatePolicyDecision> {
  if (request.binding?.readOnly && !isReadOnlyAllowedExternalTool(request.toolName)) {
    return {
      action: 'deny',
      reason: `Read-only governed employee cannot invoke mutating tool "${request.toolName}".`
    }
  }
  if (customEvaluator) {
    return customEvaluator(request)
  }
  if (request.binding?.governed && !isReadOnlyAllowedExternalTool(request.toolName)) {
    return { action: 'ask', danger: true }
  }
  return { action: 'allow' }
}

export function buildPendingExternalCliAsk(
  ctx: ExternalCliGateApprovalRequest & {
    decision: Extract<ExternalCliGatePolicyDecision, { action: 'ask' }>
  },
  createdAt: number,
  budgetMs: number
): UnifiedApprovalAsk {
  const askId = `cli-ask-${randomUUID().slice(0, 12)}`
  const options: UnifiedApprovalAsk['options'] = [
    { id: 'allow', label: 'Allow', kind: 'allow_once' },
    { id: 'deny', label: 'Deny', kind: 'deny' }
  ]
  const screenAskId = computeScreenAskIdForExternalCliGate({
    sessionId: ctx.sessionId,
    toolName: ctx.toolName,
    command: ctx.command,
    args: ctx.input,
    options
  })
  const argsPreview = formatExternalCliArgsPreview(ctx.input)
  return {
    askId,
    screenAskId,
    source: 'external_cli_gate',
    agent: ctx.source,
    sessionId: ctx.sessionId,
    paneKey: ctx.paneKey,
    worktreeId: ctx.worktreeId,
    ...(ctx.binding?.botId ? { botId: ctx.binding.botId } : {}),
    ...(ctx.binding?.botName ? { botName: ctx.binding.botName } : {}),
    toolName: ctx.toolName,
    title: ctx.decision.title ?? `${ctx.source.toUpperCase()} · ${ctx.toolName}`,
    detail: ctx.decision.detail ?? ctx.command ?? argsPreview,
    command: ctx.command,
    argsPreview,
    failPolicy: ctx.failPolicy,
    danger: ctx.decision.danger ?? true,
    options,
    createdAt,
    expiresAt: createdAt + budgetMs
  }
}
